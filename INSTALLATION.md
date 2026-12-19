# Installation

## Requirements

- Windows 10 or 11.
- Python 3.11–3.13 (64-bit recommended).
- Node.js 20.9 or later with npm.
- PowerShell.

No Docker, account, cloud service, external API key, or network connection at runtime is needed. A network connection is needed to install npm/Python packages.

## Set up the backend

From the repository root in PowerShell:

```powershell
py -3.13 -m venv backend\.venv
backend\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r backend\requirements.txt
python -m alembic -c backend\alembic.ini upgrade head
```

If PowerShell prevents environment activation, either use `Set-ExecutionPolicy -Scope Process Bypass` for the current terminal or invoke `backend\.venv\Scripts\python.exe` directly.

## Set up the frontend

```powershell
cd web
npm ci
Copy-Item .env.local.example .env.local
```

`NEXT_PUBLIC_API_URL` defaults to `http://localhost:8000`. Change it only if the API is served from a different local address; restart Next.js after editing.

## Run in development

Open two terminals at the repository root.

Terminal 1:

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --reload
```

Terminal 2:

```powershell
cd web
npm run dev
```

Visit `http://localhost:3000`. The API health check is `http://localhost:8000/api/health`; interactive API documentation is `http://localhost:8000/docs`.

After both dependencies are installed, `start-reprolab.bat` launches each development service in its own terminal window.

## Production builds

```powershell
cd web
npm run build
npm start
```

Run the backend separately with:

```powershell
backend\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

This release is intended for one user's local machine. Do not expose the API to an untrusted network.

## Storage and environment variables

Backend variables are documented in `backend/.env.example`:

- `REPROLAB_DATA_DIR`: directory for `reprolab.db` and managed CSV files; defaults to `backend/data`.
- `REPROLAB_MAX_UPLOAD_MB`: maximum upload size in MiB; defaults to 20.
- `REPROLAB_CORS_ORIGINS`: comma-separated allowed frontend origins; defaults to `http://localhost:3000,http://127.0.0.1:3000`.

Frontend setting: `NEXT_PUBLIC_API_URL` in `web/.env.local.example`.

The app creates its SQLite tables on startup. Alembic is included for explicit schema upgrades; run the upgrade command after installing backend packages.

## Troubleshooting

- **API connection error in the browser:** start the backend and check `/api/health`; verify `NEXT_PUBLIC_API_URL`.
- **CSV rejected:** use a UTF-8 CSV with a header row and data rows. Current limits are 20 MiB, 100,000 rows, and 200 columns for import; experiments accept up to 50,000 rows and 100 columns.
- **Experiment fails:** check the target column has at least two classes and every class occurs at least twice. Read the stored run error in the Experiments view.
- **Python install fails:** use a supported 64-bit Python 3.11–3.13 and recreate the virtual environment before installing the pinned requirements.
- **Database migration issue:** stop the backend before running Alembic. Back up `backend/data` before any manual database operation.
- **Port already in use:** configure Uvicorn's `--port` and update `NEXT_PUBLIC_API_URL` to match.
