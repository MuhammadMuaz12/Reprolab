# API overview

Base URL: `http://localhost:8000`. Interactive OpenAPI docs: `/docs`.

## Health and dashboard

- `GET /api/health`
- `GET /api/dashboard` — live project, dataset, experiment, completed run, attention, and recent activity data.

## Projects

- `GET /api/projects?search=&status=all|active|archived`
- `POST /api/projects`
- `GET /api/projects/{project_id}`
- `PATCH /api/projects/{project_id}`
- `DELETE /api/projects/{project_id}?confirm=true`
- `GET /api/projects/{project_id}/notes`
- `POST /api/projects/{project_id}/notes`
- `PATCH /api/notes/{note_id}`
- `DELETE /api/notes/{note_id}`

## Datasets

- `POST /api/projects/{project_id}/datasets` — multipart fields `file`, `source`, `license`.
- `GET /api/projects/{project_id}/datasets`
- `GET /api/datasets/{dataset_id}` — metadata, preview, numeric summary.
- `GET /api/datasets/{dataset_id}/compare/{other_id}` — hashes, dimensions, and column differences.

## Experiments and reports

- `POST /api/projects/{project_id}/experiments`
- `GET /api/projects/{project_id}/experiments`
- `GET /api/experiments/{experiment_id}`
- `POST /api/experiments/{experiment_id}/run`
- `POST /api/experiments/{experiment_id}/reproduce`
- `GET /api/experiments/{experiment_id}/compare?reference_run=...&reproduced_run=...`
- `POST /api/experiments/{experiment_id}/verify?reference_run=...&reproduced_run=...&tolerance=1e-8`
- `GET /api/experiments/{experiment_id}/report?format=json|csv|pdf`

Experiment payloads allow only `logistic_regression` or `linear_svc`; parameter keys are `C` and `max_iter`. The worker validates parameter ranges again. Error responses include a human-readable `detail`; failed computation is also recorded as a failed run.
