# ReproLab

**Make research reproducible. Make results verifiable.**

ReproLab is a local-first research workspace for students and independent researchers. It keeps project context, original tabular datasets, experiment settings, measured outputs, and repeatability evidence together without accounts, cloud execution, paid APIs, or uploaded user code.

## What works in this first release

- Create, edit, archive, search, and delete research projects.
- Import UTF-8 CSV files (up to 20 MB) into app-managed local storage, inspect previews and missing values, and compute exact SHA-256 fingerprints.
- Configure and run local Logistic Regression or Linear SVC classification using numeric/categorical preprocessing or TF-IDF text features.
- Save actual metrics, confusion matrices, classification reports, dataset fingerprints, model configuration, and Python/library versions.
- Repeat a saved experiment, compare run metrics, and check dataset, configuration, environment, execution, artifacts, and numerical agreement.
- Export stored project/experiment information as JSON, metrics as CSV, and a printable PDF.
- Download editable Markdown templates for project, dataset, methodology, environment, verification, and results/limitations documentation.
- Use a responsive interface with light and dark themes.

This is an initial release, not a general-purpose notebook runner. Reproducibility checks cover recorded computational repeatability; they do not prove that a research question, dataset, or scientific conclusion is valid. See [known limitations](docs/ARCHITECTURE.md#current-limitations).

## Windows quick start

Requirements: Windows 10/11, Python 3.11–3.13, and Node.js 20.9 or later.

```powershell
py -3.13 -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
python -m pip install -r backend\requirements.txt
python -m alembic -c backend\alembic.ini upgrade head
cd web
npm ci
Copy-Item .env.local.example .env.local
```

In the first terminal, from the repository root:

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

In a second terminal:

```powershell
cd web
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Alternatively, after dependencies are installed, run `start-reprolab.bat` to open the API and frontend in separate Windows terminals. More detail and troubleshooting are in [Installation](docs/INSTALLATION.md).

The API is available at [http://localhost:8000](http://localhost:8000), with interactive OpenAPI documentation at `/docs`.

## Quick walkthrough

1. Create a research project and enter a research question.
2. Import a UTF-8 CSV. The file is copied into local managed storage unchanged and fingerprinted.
3. Inspect the preview, columns, missing-value counts, and numerical summaries.
4. Configure a classification experiment: select the target and algorithm, set a seed and test split, and optionally select a text feature for TF-IDF.
5. Run the saved configuration; ReproLab computes metrics from held-out predictions and stores the result and environment.
6. Reproduce the experiment with the same stored configuration, then run verification to see each check and its evidence.
7. Export the recorded information as PDF, JSON, or metrics CSV.

An example fixture and configuration are in [examples/](examples/).

## Architecture

- `web/`: Next.js, React, TypeScript, Tailwind CSS, and Lucide icons.
- `backend/`: FastAPI, Pydantic, SQLAlchemy, Alembic, SQLite, pandas, and scikit-learn.
- `backend/data/`: default private local database and managed CSV storage (ignored by Git).
- `docs/`: Windows install, user, architecture, API, and test documentation.

The API only reads and writes app-managed dataset paths. CSV size and table dimensions are bounded; experiment execution runs a fixed Python worker with validated estimator choices and a 30-second timeout. Arbitrary user code is not executed. No network service is required at runtime.

## Configuration

See [backend/.env.example](backend/.env.example) and [web/.env.local.example](web/.env.local.example). The backend defaults to `backend/data`; set `REPROLAB_DATA_DIR` to change the database and dataset storage location. Keep this location private and backed up according to your institution's data policy.

## Tests and builds

```powershell
cd backend
python -m pytest
cd ..\web
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

The backend tests create a project, import a real CSV fixture, perform two actual classifier executions, compare and verify them, and check PDF/JSON/CSV exports. Playwright starts isolated local API/frontend services, exercises the complete workflow in Chromium, and checks mobile navigation/theme behavior.

## Deployment

Local use is the primary, supported mode. ReproLab keeps its SQLite database and uploaded CSVs on a persistent local disk, and its experiment worker launches a Python subprocess.

Vercel can host only the `web/` Next.js frontend. The frontend is not a replacement for the backend and will show a clear message when the API is unavailable.

A separately hosted backend would need a host with persistent disk, such as Render, Railway, or Fly.io. Because ReproLab currently has no login, add authentication before exposing the backend publicly.

## Visual demo

Run the app and use the quick walkthrough above for an interactive demonstration. Screenshots are not included yet; the UI has no seeded dashboard values or fabricated activity.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). ReproLab is released under the [MIT License](LICENSE).
