import hashlib
import html
import json
import math
import re
import subprocess
import sys
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from csv import Error as CsvParsingError
from csv import reader as csv_reader
from io import BytesIO, StringIO
from pathlib import Path
from uuid import uuid4

import pandas as pd
from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy import func
from sqlalchemy.orm import Session

from . import models
from .config import CORS_ORIGINS, DATA_DIR, MAX_UPLOAD_BYTES
from .database import Base, engine, get_db
from .models import (
    Dataset,
    DatasetVersion,
    Experiment,
    ExperimentArtifact,
    ExperimentConfiguration,
    ExperimentMetric,
    ExperimentRun,
    ResearchNote,
    ResearchProject,
    ReproducibilityCheck,
    ReproducibilityReport,
)
from .schemas import (
    ExperimentCreate,
    ProjectCreate,
    ProjectUpdate,
    ResearchNoteCreate,
    ResearchNoteUpdate,
)


DATASETS_DIR = (DATA_DIR / "datasets").resolve()
DATASETS_DIR.mkdir(parents=True, exist_ok=True)
MAX_DATASET_ROWS = 100000
MAX_DATASET_COLUMNS = 200
WORKER_TIMEOUT_SECONDS = 30

@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title="ReproLab API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def require_local_browser_origin(request, call_next):
    origin = request.headers.get("origin")
    if request.method not in {"GET", "HEAD", "OPTIONS"} and origin and origin not in CORS_ORIGINS:
        return JSONResponse(status_code=403, content={"detail": "Requests from this browser origin are not allowed."})
    return await call_next(request)


def json_dump(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def safe_dataset_path(dataset: Dataset) -> Path:
    if not re.fullmatch(r"[0-9a-f]{32}\.csv", dataset.stored_name):
        raise HTTPException(status_code=500, detail="Dataset storage reference is invalid.")
    path = (DATASETS_DIR / dataset.stored_name).resolve()
    if path.parent != DATASETS_DIR:
        raise HTTPException(status_code=500, detail="Dataset storage reference is outside managed storage.")
    return path


def project_output(project: ResearchProject) -> dict:
    return {
        "id": project.id,
        "title": project.title,
        "description": project.description,
        "research_question": project.research_question,
        "research_field": project.research_field,
        "author": project.author,
        "notes": project.notes,
        "status": project.status,
        "created_at": project.created_at.isoformat(),
        "updated_at": project.updated_at.isoformat(),
        "dataset_count": len(project.datasets),
        "experiment_count": len(project.experiments),
    }


def run_output(run: ExperimentRun) -> dict:
    return {
        "id": run.id,
        "status": run.status,
        "dataset_sha256": run.dataset_sha256,
        "config_sha256": run.config_sha256,
        "environment": json.loads(run.environment_json),
        "metrics": json.loads(run.metrics_json),
        "artifacts": json.loads(run.artifacts_json),
        "error_message": run.error_message,
        "started_at": run.started_at.isoformat(),
        "completed_at": run.completed_at.isoformat(),
    }


def experiment_output(experiment: Experiment) -> dict:
    latest = max(experiment.runs, key=lambda run: run.completed_at, default=None)
    return {
        "id": experiment.id,
        "project_id": experiment.project_id,
        "dataset_id": experiment.dataset_id,
        "name": experiment.name,
        "description": experiment.description,
        "config": json.loads(experiment.config_json),
        "created_at": experiment.created_at.isoformat(),
        "run_count": len(experiment.runs),
        "latest_run": run_output(latest) if latest else None,
    }


def get_project_or_404(db: Session, project_id: str) -> ResearchProject:
    project = db.get(ResearchProject, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Research project not found.")
    return project


def get_dataset_or_404(db: Session, dataset_id: str) -> Dataset:
    dataset = db.get(Dataset, dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    return dataset


def get_experiment_or_404(db: Session, experiment_id: str) -> Experiment:
    experiment = db.get(Experiment, experiment_id)
    if experiment is None:
        raise HTTPException(status_code=404, detail="Experiment not found.")
    return experiment


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/dashboard")
def dashboard(db: Session = Depends(get_db)):
    projects = db.query(ResearchProject).order_by(ResearchProject.updated_at.desc()).all()
    datasets = db.query(func.count(Dataset.id)).scalar() or 0
    experiments = db.query(func.count(Experiment.id)).scalar() or 0
    completed = db.query(func.count(ExperimentRun.id)).filter(ExperimentRun.status == "completed").scalar() or 0
    recent_runs = (
        db.query(ExperimentRun)
        .filter(ExperimentRun.status == "completed")
        .order_by(ExperimentRun.completed_at.desc())
        .limit(5)
        .all()
    )
    experiment_names = {
        experiment.id: experiment.name
        for experiment in db.query(Experiment).filter(
            Experiment.id.in_([run.experiment_id for run in recent_runs])
        ).all()
    } if recent_runs else {}
    return {
        "project_count": len(projects),
        "dataset_count": datasets,
        "experiment_count": experiments,
        "completed_run_count": completed,
        "attention_count": sum(project.status == "active" and not project.research_question for project in projects),
        "projects": [project_output(project) for project in projects[:5]],
        "activity": [
            {
                "type": "experiment_run",
                "experiment_name": experiment_names.get(run.experiment_id, "Experiment"),
                "status": run.status,
                "completed_at": run.completed_at.isoformat(),
            }
            for run in recent_runs
        ],
    }


@app.get("/api/projects")
def list_projects(search: str = "", status: str = Query(default="all", pattern="^(all|active|archived)$"), db: Session = Depends(get_db)):
    query = db.query(ResearchProject)
    if status != "all":
        query = query.filter(ResearchProject.status == status)
    if search.strip():
        term = f"%{search.strip()}%"
        query = query.filter(ResearchProject.title.ilike(term))
    return [project_output(project) for project in query.order_by(ResearchProject.updated_at.desc()).all()]


@app.post("/api/projects", status_code=201)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)):
    project = ResearchProject(**payload.model_dump())
    db.add(project)
    db.commit()
    db.refresh(project)
    return project_output(project)


@app.get("/api/projects/{project_id}")
def get_project(project_id: str, db: Session = Depends(get_db)):
    return project_output(get_project_or_404(db, project_id))


@app.patch("/api/projects/{project_id}")
def update_project(project_id: str, payload: ProjectUpdate, db: Session = Depends(get_db)):
    project = get_project_or_404(db, project_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(project, key, value)
    db.commit()
    db.refresh(project)
    return project_output(project)


@app.delete("/api/projects/{project_id}")
def delete_project(project_id: str, confirm: bool = False, db: Session = Depends(get_db)):
    if not confirm:
        raise HTTPException(status_code=400, detail="Set confirm=true after reviewing the project deletion.")
    project = get_project_or_404(db, project_id)
    stored_names = [dataset.stored_name for dataset in project.datasets]
    db.delete(project)
    db.commit()
    for stored_name in stored_names:
        if re.fullmatch(r"[0-9a-f]{32}\.csv", stored_name):
            path = (DATASETS_DIR / stored_name).resolve()
            if path.parent == DATASETS_DIR and path.exists():
                try:
                    path.unlink()
                except OSError as error:
                    raise HTTPException(
                        status_code=500,
                        detail=f"Project was deleted, but managed dataset cleanup failed: {error}",
                    ) from error
    return {"deleted": True}


def note_output(note: ResearchNote) -> dict:
    return {
        "id": note.id,
        "project_id": note.project_id,
        "title": note.title,
        "body": note.body,
        "created_at": note.created_at.isoformat(),
        "updated_at": note.updated_at.isoformat(),
    }


@app.get("/api/projects/{project_id}/notes")
def list_notes(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    notes = db.query(ResearchNote).filter(ResearchNote.project_id == project_id).order_by(ResearchNote.updated_at.desc()).all()
    return [note_output(note) for note in notes]


@app.post("/api/projects/{project_id}/notes", status_code=201)
def create_note(project_id: str, payload: ResearchNoteCreate, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    note = ResearchNote(project_id=project_id, **payload.model_dump())
    db.add(note)
    db.commit()
    db.refresh(note)
    return note_output(note)


@app.patch("/api/notes/{note_id}")
def update_note(note_id: str, payload: ResearchNoteUpdate, db: Session = Depends(get_db)):
    note = db.get(ResearchNote, note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Research note not found.")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(note, key, value)
    db.commit()
    db.refresh(note)
    return note_output(note)


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: str, db: Session = Depends(get_db)):
    note = db.get(ResearchNote, note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Research note not found.")
    db.delete(note)
    db.commit()
    return {"deleted": True}


@app.post("/api/projects/{project_id}/datasets", status_code=201)
async def import_dataset(
    project_id: str,
    file: UploadFile = File(...),
    source: str = Form(default="", max_length=2000),
    license: str = Form(default="", max_length=160),
    db: Session = Depends(get_db),
):
    project = get_project_or_404(db, project_id)
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=415, detail="Only CSV files are supported.")
    contents = await file.read(MAX_UPLOAD_BYTES + 1)
    if not contents:
        raise HTTPException(status_code=400, detail="The uploaded CSV is empty.")
    if len(contents) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"CSV files are limited to {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")

    try:
        decoded = contents.decode("utf-8-sig")
        raw_headers = next(csv_reader(StringIO(decoded)), [])
        frame = pd.read_csv(BytesIO(contents), encoding="utf-8-sig")
    except (UnicodeDecodeError, pd.errors.ParserError, ValueError, CsvParsingError) as error:
        raise HTTPException(status_code=400, detail=f"Could not read CSV: {error}") from error
    if frame.empty or frame.shape[0] > MAX_DATASET_ROWS or frame.shape[1] > MAX_DATASET_COLUMNS:
        raise HTTPException(
            status_code=400,
            detail=f"CSV must contain data and stay within {MAX_DATASET_ROWS:,} rows and {MAX_DATASET_COLUMNS} columns.",
        )
    if any(not str(column).strip() for column in raw_headers):
        raise HTTPException(status_code=400, detail="Every CSV column must have a non-empty header.")
    if len(set(raw_headers)) != len(raw_headers):
        raise HTTPException(status_code=400, detail="CSV column headers must be unique.")

    raw_name = file.filename.replace("\\", "/").split("/")[-1]
    original_name = raw_name[:255]
    stored_name = f"{uuid4().hex}.csv"
    destination = DATASETS_DIR / stored_name
    dataset_id = str(uuid4())
    dataset = Dataset(
        id=dataset_id,
        project_id=project.id,
        original_name=original_name,
        stored_name=stored_name,
        sha256=hashlib.sha256(contents).hexdigest(),
        size_bytes=len(contents),
        row_count=len(frame),
        column_count=len(frame.columns),
        columns_json=json_dump([
            {"name": str(column), "dtype": str(dtype)}
            for column, dtype in frame.dtypes.items()
        ]),
        missing_json=json_dump({
            str(column): int(count)
            for column, count in frame.isna().sum().items()
        }),
        source=source.strip(),
        license=license.strip(),
    )
    try:
        with destination.open("xb") as target:
            target.write(contents)
        db.add_all([
            dataset,
            DatasetVersion(
                dataset_id=dataset_id,
                version_number=1,
                sha256=dataset.sha256,
                size_bytes=dataset.size_bytes,
            ),
        ])
        db.commit()
        db.refresh(dataset)
    except Exception:
        db.rollback()
        if destination.exists():
            destination.unlink()
        raise
    return dataset_output(dataset)


def dataset_output(dataset: Dataset) -> dict:
    return {
        "id": dataset.id,
        "project_id": dataset.project_id,
        "file_name": dataset.original_name,
        "size_bytes": dataset.size_bytes,
        "sha256": dataset.sha256,
        "row_count": dataset.row_count,
        "column_count": dataset.column_count,
        "columns": json.loads(dataset.columns_json),
        "missing_values": json.loads(dataset.missing_json),
        "source": dataset.source,
        "license": dataset.license,
        "created_at": dataset.created_at.isoformat(),
        "versions": [
            {
                "version_number": version.version_number,
                "sha256": version.sha256,
                "size_bytes": version.size_bytes,
                "created_at": version.created_at.isoformat(),
            }
            for version in dataset.versions
        ],
    }


@app.get("/api/projects/{project_id}/datasets")
def list_datasets(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    datasets = db.query(Dataset).filter(Dataset.project_id == project_id).order_by(Dataset.created_at.desc()).all()
    return [dataset_output(dataset) for dataset in datasets]


@app.get("/api/datasets/{dataset_id}")
def inspect_dataset(dataset_id: str, db: Session = Depends(get_db)):
    dataset = get_dataset_or_404(db, dataset_id)
    path = safe_dataset_path(dataset)
    if not path.is_file():
        raise HTTPException(status_code=410, detail="The managed dataset file is missing.")
    try:
        frame = pd.read_csv(path, encoding="utf-8-sig")
    except (UnicodeDecodeError, pd.errors.ParserError, ValueError) as error:
        raise HTTPException(status_code=500, detail=f"Stored dataset could not be inspected: {error}") from error
    preview = json.loads(frame.head(12).to_json(orient="records", date_format="iso"))
    numeric = frame.select_dtypes(include="number")
    descriptive = json.loads(numeric.describe().to_json()) if not numeric.empty else {}
    return {
        **dataset_output(dataset),
        "preview": preview,
        "numeric_summary": descriptive,
    }


@app.get("/api/datasets/{dataset_id}/compare/{other_id}")
def compare_datasets(dataset_id: str, other_id: str, db: Session = Depends(get_db)):
    first = get_dataset_or_404(db, dataset_id)
    second = get_dataset_or_404(db, other_id)
    if first.project_id != second.project_id:
        raise HTTPException(status_code=400, detail="Only datasets in the same project can be compared.")
    first_columns = {item["name"] for item in json.loads(first.columns_json)}
    second_columns = {item["name"] for item in json.loads(second.columns_json)}
    return {
        "same_content": first.sha256 == second.sha256,
        "first": dataset_output(first),
        "second": dataset_output(second),
        "added_columns": sorted(second_columns - first_columns),
        "removed_columns": sorted(first_columns - second_columns),
        "row_count_difference": second.row_count - first.row_count,
    }


def validate_experiment_payload(payload: ExperimentCreate):
    allowed = {
        "logistic_regression": {"C", "max_iter"},
        "linear_svc": {"C", "max_iter"},
    }[payload.algorithm]
    if set(payload.parameters) - allowed:
        raise HTTPException(status_code=422, detail="Unsupported model parameter for the selected algorithm.")
    for name, value in payload.parameters.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise HTTPException(status_code=422, detail=f"Model parameter '{name}' must be numeric.")
        if not math.isfinite(float(value)):
            raise HTTPException(status_code=422, detail=f"Model parameter '{name}' must be finite.")
    if "C" in payload.parameters and not 0.0001 <= float(payload.parameters["C"]) <= 10000:
        raise HTTPException(status_code=422, detail="Model parameter C must be between 0.0001 and 10000.")
    if "max_iter" in payload.parameters and (
        int(payload.parameters["max_iter"]) != payload.parameters["max_iter"]
        or not 50 <= int(payload.parameters["max_iter"]) <= 10000
    ):
        raise HTTPException(status_code=422, detail="Model parameter max_iter must be an integer from 50 to 10000.")


@app.post("/api/projects/{project_id}/experiments", status_code=201)
def create_experiment(project_id: str, payload: ExperimentCreate, db: Session = Depends(get_db)):
    validate_experiment_payload(payload)
    project = get_project_or_404(db, project_id)
    dataset = get_dataset_or_404(db, payload.dataset_id)
    if dataset.project_id != project.id:
        raise HTTPException(status_code=400, detail="Choose a dataset belonging to this project.")
    if payload.target_column not in {column["name"] for column in json.loads(dataset.columns_json)}:
        raise HTTPException(status_code=422, detail="The target column does not exist in this dataset.")
    if payload.text_column and (
        payload.text_column == payload.target_column
        or payload.text_column not in {column["name"] for column in json.loads(dataset.columns_json)}
    ):
        raise HTTPException(status_code=422, detail="Choose a valid text feature column different from the target.")
    config = {
        "algorithm": payload.algorithm,
        "target_column": payload.target_column,
        "text_column": payload.text_column,
        "random_seed": payload.random_seed,
        "test_size": payload.test_size,
        "parameters": payload.parameters,
        "preprocessing": "TF-IDF (1-2 grams, 10,000 feature cap)" if payload.text_column else
        "Numeric median imputation + standard scaling; categorical mode imputation + one-hot encoding",
    }
    experiment = Experiment(
        project_id=project.id,
        dataset_id=dataset.id,
        name=payload.name,
        description=payload.description,
        config_json=json_dump(config),
    )
    config_hash = hashlib.sha256(json_dump(config).encode("utf-8")).hexdigest()
    db.add_all([
        experiment,
        ExperimentConfiguration(
            experiment=experiment,
            config_sha256=config_hash,
            config_json=json_dump(config),
        ),
    ])
    db.commit()
    db.refresh(experiment)
    return experiment_output(experiment)


@app.get("/api/projects/{project_id}/experiments")
def list_experiments(project_id: str, db: Session = Depends(get_db)):
    get_project_or_404(db, project_id)
    experiments = (
        db.query(Experiment)
        .filter(Experiment.project_id == project_id)
        .order_by(Experiment.created_at.desc())
        .all()
    )
    return [experiment_output(experiment) for experiment in experiments]


@app.get("/api/experiments/{experiment_id}")
def get_experiment(experiment_id: str, db: Session = Depends(get_db)):
    return experiment_output(get_experiment_or_404(db, experiment_id))


def execute_experiment(experiment: Experiment, dataset: Dataset, db: Session) -> ExperimentRun:
    config = json.loads(experiment.config_json)
    started_at = datetime.now(timezone.utc)
    path = safe_dataset_path(dataset)
    calculated_hash = ""
    config_hash = hashlib.sha256(json_dump(config).encode("utf-8")).hexdigest()
    status = "failed"
    metrics = {}
    artifacts = {}
    environment = {}
    error_message = ""
    try:
        if not path.is_file():
            raise ValueError("The managed dataset file is missing.")
        calculated_hash = sha256_file(path)
        if calculated_hash != dataset.sha256:
            raise ValueError("Dataset fingerprint changed after import; experiment was not run.")
        request = json_dump({"csv_path": str(path), "config": config})
        completed = subprocess.run(
            [sys.executable, "-m", "app.worker"],
            input=request,
            capture_output=True,
            text=True,
            timeout=WORKER_TIMEOUT_SECONDS,
            cwd=str(Path(__file__).resolve().parents[1]),
            check=False,
        )
        if completed.returncode != 0:
            try:
                details = json.loads(completed.stdout).get("error", "")
            except json.JSONDecodeError:
                details = ""
            raise ValueError(details or completed.stderr.strip()[-2000:] or "The controlled experiment worker failed.")
        output = json.loads(completed.stdout)
        if not output.get("ok"):
            raise ValueError(output.get("error", "The experiment did not complete successfully."))
        status = "completed"
        metrics = output["metrics"]
        artifacts = output["artifacts"]
        environment = output["environment"]
    except subprocess.TimeoutExpired as error:
        error_message = f"Experiment exceeded the {WORKER_TIMEOUT_SECONDS}-second execution limit."
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as error:
        error_message = str(error)

    completed_at = datetime.now(timezone.utc)
    run = ExperimentRun(
        experiment_id=experiment.id,
        status=status,
        dataset_sha256=calculated_hash or dataset.sha256,
        config_sha256=config_hash,
        environment_json=json_dump(environment),
        metrics_json=json_dump(metrics),
        artifacts_json=json_dump(artifacts),
        error_message=error_message,
        started_at=started_at,
        completed_at=completed_at,
    )
    db.add(run)
    db.flush()
    db.add_all([
        ExperimentMetric(run_id=run.id, metric_name=name, value=float(value))
        for name, value in metrics.items()
    ])
    db.add_all([
        ExperimentArtifact(run_id=run.id, artifact_type=name, content_json=json_dump(value))
        for name, value in artifacts.items()
    ])
    db.commit()
    db.refresh(run)
    if status != "completed":
        raise HTTPException(status_code=422, detail=error_message)
    return run


@app.post("/api/experiments/{experiment_id}/run", status_code=201)
def run_experiment(experiment_id: str, db: Session = Depends(get_db)):
    experiment = get_experiment_or_404(db, experiment_id)
    dataset = get_dataset_or_404(db, experiment.dataset_id)
    return run_output(execute_experiment(experiment, dataset, db))


@app.post("/api/experiments/{experiment_id}/reproduce", status_code=201)
def reproduce_experiment(experiment_id: str, db: Session = Depends(get_db)):
    experiment = get_experiment_or_404(db, experiment_id)
    dataset = get_dataset_or_404(db, experiment.dataset_id)
    return run_output(execute_experiment(experiment, dataset, db))


def runs_for_comparison(experiment: Experiment, reference_id: str, reproduced_id: str):
    runs = {run.id: run for run in experiment.runs}
    if reference_id not in runs or reproduced_id not in runs:
        raise HTTPException(status_code=404, detail="Both comparison runs must belong to this experiment.")
    reference, reproduced = runs[reference_id], runs[reproduced_id]
    if reference.status != "completed" or reproduced.status != "completed":
        raise HTTPException(status_code=422, detail="Only completed runs can be compared.")
    original_metrics = json.loads(reference.metrics_json)
    reproduced_metrics = json.loads(reproduced.metrics_json)
    differences = {}
    for key in sorted(set(original_metrics) | set(reproduced_metrics)):
        if key not in original_metrics or key not in reproduced_metrics:
            differences[key] = {"absolute": None, "relative": None}
            continue
        absolute = abs(float(reproduced_metrics[key]) - float(original_metrics[key]))
        relative = absolute / abs(float(original_metrics[key])) if float(original_metrics[key]) != 0 else None
        differences[key] = {"absolute": absolute, "relative": relative}
    return {
        "reference": run_output(reference),
        "reproduced": run_output(reproduced),
        "differences": differences,
        "configurations_match": reference.config_sha256 == reproduced.config_sha256,
        "datasets_match": reference.dataset_sha256 == reproduced.dataset_sha256,
        "environments_match": json.loads(reference.environment_json) == json.loads(reproduced.environment_json),
    }


@app.get("/api/experiments/{experiment_id}/compare")
def compare_runs(
    experiment_id: str,
    reference_run: str,
    reproduced_run: str,
    db: Session = Depends(get_db),
):
    experiment = get_experiment_or_404(db, experiment_id)
    return runs_for_comparison(experiment, reference_run, reproduced_run)


@app.post("/api/experiments/{experiment_id}/verify")
def verify_experiment(
    experiment_id: str,
    reference_run: str | None = None,
    reproduced_run: str | None = None,
    tolerance: float = Query(default=1e-8, ge=0, le=1),
    db: Session = Depends(get_db),
):
    experiment = get_experiment_or_404(db, experiment_id)
    completed_runs = sorted(
        [run for run in experiment.runs if run.status == "completed"],
        key=lambda run: run.completed_at,
    )
    if not reference_run and not reproduced_run and len(completed_runs) < 2:
        available_run = completed_runs[-1].id if completed_runs else None
        checks = [{
            "name": "two_successful_runs_available",
            "passed": False,
            "evidence": f"{len(completed_runs)} successful run(s) are available; two distinct runs are required.",
        }]
        result = {
            "status": "incomplete",
            "summary": "Insufficient information: run the configured experiment successfully twice.",
            "reference_run_id": available_run,
            "reproduced_run_id": None,
            "checks": checks,
            "comparison": None,
        }
        db.add(ReproducibilityCheck(
            experiment_id=experiment.id,
            reference_run_id=available_run,
            reproduced_run_id=None,
            status="incomplete",
            checks_json=json_dump(checks),
        ))
        db.commit()
        return result
    reference_run = reference_run or (completed_runs[-2].id if len(completed_runs) >= 2 else None)
    reproduced_run = reproduced_run or (completed_runs[-1].id if completed_runs else None)
    if not reference_run or not reproduced_run or reference_run == reproduced_run:
        raise HTTPException(status_code=422, detail="Two distinct completed runs are required for verification.")
    comparison = runs_for_comparison(experiment, reference_run, reproduced_run)
    dataset = get_dataset_or_404(db, experiment.dataset_id)
    dataset_path = safe_dataset_path(dataset)
    file_exists = dataset_path.is_file()
    current_dataset_hash = sha256_file(dataset_path) if file_exists else ""
    config = json.loads(experiment.config_json)
    metric_diffs = comparison["differences"]
    metrics_agree = bool(metric_diffs) and all(
        item["absolute"] is not None and item["absolute"] <= tolerance
        for item in metric_diffs.values()
    )
    checks = [
        {"name": "original_dataset_available", "passed": file_exists, "evidence": "Dataset file is present in managed storage." if file_exists else "Dataset file is missing."},
        {"name": "dataset_fingerprint_match", "passed": current_dataset_hash == dataset.sha256 and comparison["datasets_match"] and dataset.sha256 == comparison["reference"]["dataset_sha256"], "evidence": {"recorded": dataset.sha256, "current": current_dataset_hash or "Unavailable"}},
        {"name": "configuration_and_seed_recorded", "passed": bool(config.get("algorithm") and config.get("random_seed") is not None and config.get("target_column")), "evidence": config},
        {"name": "software_versions_recorded", "passed": bool(comparison["reference"]["environment"] and comparison["reproduced"]["environment"]), "evidence": comparison["reproduced"]["environment"]},
        {"name": "preprocessing_recorded", "passed": bool(config.get("preprocessing")), "evidence": config.get("preprocessing") or "Not recorded"},
        {"name": "both_executions_succeeded", "passed": True, "evidence": "Both referenced runs completed successfully."},
        {"name": "required_metrics_available", "passed": bool(comparison["reference"]["metrics"]) and set(comparison["reference"]["metrics"]) == set(comparison["reproduced"]["metrics"]), "evidence": sorted(comparison["reference"]["metrics"])},
        {"name": "output_artifacts_present", "passed": bool(comparison["reference"]["artifacts"]) and bool(comparison["reproduced"]["artifacts"]), "evidence": "Both runs contain saved evaluation artifacts."},
        {"name": "reproduced_results_within_tolerance", "passed": metrics_agree, "evidence": {"tolerance": tolerance, "differences": metric_diffs}},
        {"name": "configuration_and_environment_match", "passed": comparison["configurations_match"] and comparison["environments_match"], "evidence": {"configuration_match": comparison["configurations_match"], "environment_match": comparison["environments_match"]}},
    ]
    passed = sum(check["passed"] for check in checks)
    status = "verified" if passed == len(checks) else "partially_verified" if passed > 0 else "not_verified"
    result = {
        "status": status,
        "summary": f"{passed} of {len(checks)} reproducibility checks passed.",
        "reference_run_id": reference_run,
        "reproduced_run_id": reproduced_run,
        "checks": checks,
        "comparison": comparison,
    }
    db.add(ReproducibilityCheck(
        experiment_id=experiment.id,
        reference_run_id=reference_run,
        reproduced_run_id=reproduced_run,
        status=status,
        checks_json=json_dump(checks),
    ))
    db.commit()
    return result


def report_payload(experiment: Experiment) -> dict:
    latest_check = max(experiment.checks, key=lambda check: check.created_at, default=None)
    verification = None
    if latest_check:
        verification = {
            "status": latest_check.status,
            "created_at": latest_check.created_at.isoformat(),
            "checks": json.loads(latest_check.checks_json),
        }
    comparison = None
    completed_runs = sorted(
        [run for run in experiment.runs if run.status == "completed"],
        key=lambda run: run.completed_at,
    )
    if latest_check and latest_check.reference_run_id and latest_check.reproduced_run_id:
        comparison = runs_for_comparison(
            experiment,
            latest_check.reference_run_id,
            latest_check.reproduced_run_id,
        )
    elif len(completed_runs) >= 2:
        comparison = runs_for_comparison(experiment, completed_runs[-2].id, completed_runs[-1].id)
    return {
        "project": {
            "title": experiment.project.title,
            "research_question": experiment.project.research_question or "Not provided",
            "research_field": experiment.project.research_field or "Not provided",
            "author": experiment.project.author or "Not provided",
        },
        "dataset": dataset_output(experiment.dataset),
        "experiment": {
            "name": experiment.name,
            "description": experiment.description or "Not provided",
            "configuration": json.loads(experiment.config_json),
            "created_at": experiment.created_at.isoformat(),
        },
        "runs": [run_output(run) for run in sorted(experiment.runs, key=lambda item: item.completed_at)],
        "comparison": comparison,
        "verification": verification or "Not recorded",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "limitations": [
            "Verification applies only to the recorded local dataset, configuration, software environment, and stated numerical tolerance.",
            "A matching rerun is evidence of computational repeatability, not proof that the scientific claim is valid.",
        ],
    }


@app.get("/api/experiments/{experiment_id}/report")
def export_report(
    experiment_id: str,
    format: str = Query(default="json", pattern="^(json|pdf|csv)$"),
    db: Session = Depends(get_db),
):
    experiment = get_experiment_or_404(db, experiment_id)
    payload = report_payload(experiment)
    safe_name = re.sub(r"[^A-Za-z0-9_-]+", "-", experiment.name).strip("-") or "experiment"
    if format == "json":
        db.add(ReproducibilityReport(experiment_id=experiment.id, format=format, report_json=json_dump(payload)))
        db.commit()
        return Response(
            content=json.dumps(payload, indent=2, allow_nan=False),
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}-report.json"'},
        )
    if format == "csv":
        rows = ["run_id,status,dataset_sha256,metric,value"]
        for run in payload["runs"]:
            for metric, value in run["metrics"].items():
                rows.append(f'{run["id"]},{run["status"]},{run["dataset_sha256"]},{metric},{value}')
        db.add(ReproducibilityReport(experiment_id=experiment.id, format=format, report_json=json_dump(payload)))
        db.commit()
        return Response(
            content="\n".join(rows) + "\n",
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{safe_name}-metrics.csv"'},
        )
    buffer = BytesIO()
    document = SimpleDocTemplate(buffer, pagesize=letter, title=f"Reproducibility report: {experiment.name}")
    styles = getSampleStyleSheet()
    story = [
        Paragraph("ReproLab reproducibility report", styles["Title"]),
        Paragraph(html.escape(experiment.name), styles["Heading2"]),
        Paragraph(f"Generated: {payload['generated_at']}", styles["Normal"]),
        Spacer(1, 12),
        Paragraph("Project and research question", styles["Heading2"]),
        Paragraph(html.escape(payload["project"]["title"]), styles["Normal"]),
        Paragraph(html.escape(payload["project"]["research_question"]), styles["BodyText"]),
        Spacer(1, 8),
        Paragraph("Dataset", styles["Heading2"]),
        Paragraph(f"File: {html.escape(experiment.dataset.original_name)}", styles["Normal"]),
        Paragraph(f"SHA-256: {experiment.dataset.sha256}", styles["Normal"]),
        Paragraph(f"Dimensions: {experiment.dataset.row_count} rows x {experiment.dataset.column_count} columns", styles["Normal"]),
        Spacer(1, 8),
        Paragraph("Configuration", styles["Heading2"]),
        Paragraph(html.escape(json.dumps(payload["experiment"]["configuration"], indent=2)), styles["Code"]),
        Spacer(1, 8),
        Paragraph("Recorded runs", styles["Heading2"]),
    ]
    table_data = [["Run", "Status", "Dataset SHA-256"]]
    for run in payload["runs"]:
        table_data.append([run["id"][:8], run["status"], run["dataset_sha256"][:16] + "..."])
        for metric, value in run["metrics"].items():
            table_data.append(["", metric, str(value)])
        if run["error_message"]:
            table_data.append(["", "Error", run["error_message"][:120]])
    if len(table_data) == 1:
        table_data.append(["", "No runs recorded", ""])
    table = Table(table_data, colWidths=[90, 150, 260], repeatRows=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#15313b")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.3, colors.HexColor("#d8e1e4")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f3f7f7")]),
    ]))
    story.append(table)
    for run in payload["runs"]:
        story.append(Spacer(1, 5))
        story.append(Paragraph(f"Run environment: {html.escape(json.dumps(run['environment'], sort_keys=True))}", styles["Code"]))
    story.extend([Spacer(1, 12), Paragraph("Reproducibility checklist", styles["Heading2"])])
    if payload["verification"] == "Not recorded":
        story.append(Paragraph("Not recorded", styles["BodyText"]))
    else:
        for check in payload["verification"]["checks"]:
            state = "PASS" if check["passed"] else "FAIL"
            story.append(Paragraph(f"{state} — {html.escape(check['name'].replace('_', ' '))}: {html.escape(json.dumps(check['evidence'], sort_keys=True))}", styles["BodyText"]))
    story.extend([Spacer(1, 12), Paragraph("Limitations", styles["Heading2"])])
    for limitation in payload["limitations"]:
        story.append(Paragraph(f"- {html.escape(limitation)}", styles["BodyText"]))
    document.build(story)
    buffer.seek(0)
    db.add(ReproducibilityReport(experiment_id=experiment.id, format=format, report_json=json_dump(payload)))
    db.commit()
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{safe_name}-report.pdf"'},
    )

