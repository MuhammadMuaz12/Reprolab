import csv
import hashlib
import io

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.database import Base, SessionLocal, engine
from app.config import DATA_DIR
from app.models import Dataset, Experiment, ExperimentRun, ResearchProject
from app.main import app


@pytest.fixture
def client():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    with TestClient(app) as test_client:
        yield test_client
    with SessionLocal() as db:
        stored_names = [name for (name,) in db.query(Dataset.stored_name).all()]
        db.execute(delete(ExperimentRun))
        db.execute(delete(Experiment))
        db.execute(delete(Dataset))
        db.execute(delete(ResearchProject))
        db.commit()
    for stored_name in stored_names:
        stored_file = DATA_DIR / "datasets" / stored_name
        if stored_file.exists():
            stored_file.unlink()


def create_project(client):
    response = client.post(
        "/api/projects",
        json={
            "title": "Classifier validation",
            "description": "Small local workflow test",
            "research_question": "Can the labels be predicted from the measured features?",
            "research_field": "Machine learning",
            "author": "Test researcher",
            "notes": "",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def csv_content():
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["measurement", "size", "class"])
    for index in range(40):
        writer.writerow([index - 20, (index % 7) + 1, "negative" if index < 20 else "positive"])
    return output.getvalue().encode("utf-8")


def test_project_crud_and_confirmed_delete(client):
    project = create_project(client)
    updated = client.patch(f"/api/projects/{project['id']}", json={"title": "Updated project"})
    assert updated.status_code == 200
    assert updated.json()["title"] == "Updated project"
    invalid_null = client.patch(f"/api/projects/{project['id']}", json={"title": None})
    assert invalid_null.status_code == 422

    rejected = client.delete(f"/api/projects/{project['id']}")
    assert rejected.status_code == 400
    deleted = client.delete(f"/api/projects/{project['id']}?confirm=true")
    assert deleted.status_code == 200
    assert client.get(f"/api/projects/{project['id']}").status_code == 404


def test_end_to_end_classification_reproduction_verification_and_reports(client):
    project = create_project(client)
    content = csv_content()
    upload = client.post(
        f"/api/projects/{project['id']}/datasets",
        data={"source": "Synthetic test fixture", "license": "CC0"},
        files={"file": ("sample.csv", content, "text/csv")},
    )
    assert upload.status_code == 201, upload.text
    dataset = upload.json()
    assert dataset["sha256"] == hashlib.sha256(content).hexdigest()
    assert dataset["row_count"] == 40
    assert dataset["versions"][0]["version_number"] == 1

    inspected = client.get(f"/api/datasets/{dataset['id']}")
    assert inspected.status_code == 200
    assert len(inspected.json()["preview"]) == 12
    assert inspected.json()["missing_values"]["class"] == 0

    experiment_response = client.post(
        f"/api/projects/{project['id']}/experiments",
        json={
            "name": "Logistic baseline",
            "description": "Seeded supervised classifier",
            "dataset_id": dataset["id"],
            "target_column": "class",
            "algorithm": "logistic_regression",
            "random_seed": 12,
            "test_size": 0.25,
            "parameters": {"C": 1.0, "max_iter": 500},
        },
    )
    assert experiment_response.status_code == 201, experiment_response.text
    experiment_id = experiment_response.json()["id"]

    incomplete = client.post(f"/api/experiments/{experiment_id}/verify")
    assert incomplete.status_code == 200
    assert incomplete.json()["status"] == "incomplete"

    first = client.post(f"/api/experiments/{experiment_id}/run")
    second = client.post(f"/api/experiments/{experiment_id}/reproduce")
    assert first.status_code == 201, first.text
    assert second.status_code == 201, second.text
    first_run, second_run = first.json(), second.json()
    assert first_run["status"] == second_run["status"] == "completed"
    assert first_run["metrics"] == second_run["metrics"]
    assert first_run["artifacts"]["test_rows"] == 10
    assert set(first_run["metrics"]) == {
        "accuracy", "precision_weighted", "recall_weighted", "f1_weighted"
    }

    comparison = client.get(
        f"/api/experiments/{experiment_id}/compare",
        params={"reference_run": first_run["id"], "reproduced_run": second_run["id"]},
    )
    assert comparison.status_code == 200
    assert comparison.json()["datasets_match"] is True
    assert comparison.json()["differences"]["accuracy"]["absolute"] == 0

    verification = client.post(f"/api/experiments/{experiment_id}/verify")
    assert verification.status_code == 200
    assert verification.json()["status"] == "verified"
    assert all(check["passed"] for check in verification.json()["checks"])

    for export_format, media_type in [
        ("json", "application/json"),
        ("csv", "text/csv"),
        ("pdf", "application/pdf"),
    ]:
        report = client.get(f"/api/experiments/{experiment_id}/report?format={export_format}")
        assert report.status_code == 200
        assert media_type in report.headers["content-type"]
        assert len(report.content) > 20
        if export_format == "json":
            report_data = report.json()
            assert report_data["verification"]["status"] == "verified"
            assert report_data["comparison"]["differences"]["accuracy"]["absolute"] == 0

    with SessionLocal() as db:
        stored_name = db.get(Dataset, dataset["id"]).stored_name
    (DATA_DIR / "datasets" / stored_name).write_bytes(content + b"\n")
    tampered_verification = client.post(f"/api/experiments/{experiment_id}/verify")
    assert tampered_verification.status_code == 200
    assert tampered_verification.json()["status"] == "partially_verified"
    fingerprint_check = next(
        check for check in tampered_verification.json()["checks"]
        if check["name"] == "dataset_fingerprint_match"
    )
    assert fingerprint_check["passed"] is False

    with SessionLocal() as db:
        stored_experiment = db.get(Experiment, experiment_id)
        assert stored_experiment.configuration is not None
        assert len(stored_experiment.runs[0].metrics) == 4
        assert stored_experiment.runs[0].artifacts
        assert len(stored_experiment.checks) == 3
        assert len(stored_experiment.reports) == 3


def test_rejects_unsupported_experiment_parameters(client):
    project = create_project(client)
    upload = client.post(
        f"/api/projects/{project['id']}/datasets",
        files={"file": ("sample.csv", csv_content(), "text/csv")},
    )
    dataset_id = upload.json()["id"]
    response = client.post(
        f"/api/projects/{project['id']}/experiments",
        json={
            "name": "Invalid configuration",
            "dataset_id": dataset_id,
            "target_column": "class",
            "parameters": {"arbitrary_python": "not accepted"},
        },
    )
    assert response.status_code == 422


def test_rejects_cross_origin_mutations(client):
    response = client.post(
        "/api/projects",
        headers={"Origin": "https://untrusted.example"},
        json={"title": "Cross-origin attempt"},
    )
    assert response.status_code == 403


def test_dataset_validation_and_managed_file_cleanup(client):
    project = create_project(client)
    rejected = client.post(
        f"/api/projects/{project['id']}/datasets",
        files={"file": ("sample.txt", b"not a csv", "text/plain")},
    )
    assert rejected.status_code == 415
    duplicate_headers = client.post(
        f"/api/projects/{project['id']}/datasets",
        files={"file": ("duplicate.csv", b"feature,feature\n1,2\n3,4\n", "text/csv")},
    )
    assert duplicate_headers.status_code == 400

    upload = client.post(
        f"/api/projects/{project['id']}/datasets",
        files={"file": ("sample.csv", csv_content(), "text/csv")},
    )
    assert upload.status_code == 201
    with SessionLocal() as db:
        dataset = db.get(Dataset, upload.json()["id"])
        stored_file = DATA_DIR / "datasets" / dataset.stored_name
    assert stored_file.is_file()
    deleted = client.delete(f"/api/projects/{project['id']}?confirm=true")
    assert deleted.status_code == 200
    assert not stored_file.exists()


def test_research_notes_are_persisted_and_editable(client):
    project = create_project(client)
    note = client.post(
        f"/api/projects/{project['id']}/notes",
        json={"title": "Method decision", "body": "Use a seeded split."},
    )
    assert note.status_code == 201
    updated = client.patch(
        f"/api/notes/{note.json()['id']}",
        json={"body": "Use a stratified seeded split."},
    )
    assert updated.status_code == 200
    assert updated.json()["body"] == "Use a stratified seeded split."
    assert client.get(f"/api/projects/{project['id']}/notes").json()[0]["title"] == "Method decision"


def test_project_delete_cascades_through_dataset_experiment_and_runs(client):
    project = create_project(client)
    upload = client.post(
        f"/api/projects/{project['id']}/datasets",
        files={"file": ("sample.csv", csv_content(), "text/csv")},
    )
    dataset = upload.json()
    configuration = client.post(
        f"/api/projects/{project['id']}/experiments",
        json={
            "name": "Cleanup test",
            "dataset_id": dataset["id"],
            "target_column": "class",
            "test_size": 0.25,
        },
    )
    assert configuration.status_code == 201
    experiment_id = configuration.json()["id"]
    assert client.post(f"/api/experiments/{experiment_id}/run").status_code == 201
    with SessionLocal() as db:
        stored_name = db.get(Dataset, dataset["id"]).stored_name

    deleted = client.delete(f"/api/projects/{project['id']}?confirm=true")
    assert deleted.status_code == 200, deleted.text
    assert client.get(f"/api/experiments/{experiment_id}").status_code == 404
    assert client.get(f"/api/datasets/{dataset['id']}").status_code == 404
    assert not (DATA_DIR / "datasets" / stored_name).exists()
