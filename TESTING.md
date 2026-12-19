# Testing

## Backend end-to-end and API tests

```powershell
cd backend
python -m pytest
```

Tests use a temporary SQLite directory and a small actual CSV. The workflow test creates a project, uploads and inspects a dataset, creates a classifier configuration, executes it twice through the controlled worker, compares actual outputs, verifies the stored evidence, and downloads JSON, CSV, and PDF reports. Other tests cover project updates/deletion confirmation and rejected model parameters.

## Frontend quality checks

```powershell
cd web
npm run lint
npm run build
npx playwright install chromium
npm run test:e2e
```

The Playwright configuration starts the API with an isolated `.playwright-data` database and a separate frontend on ports 8100 and 3100. It uses `examples/classification.csv` to import data, execute and repeat real classification runs, compare and verify them, download reports, and confirm project deletion. A second browser test checks the narrow-screen navigation and dark-mode control. Install the Chromium browser once with the command above. The UI relies on the live API and reports connection errors; it does not substitute sample values when the backend is unavailable.

## Manual check

Start both processes and verify project creation, edit/archive/delete confirmation, CSV import/preview/hash, a successful experiment, repeat, verification evidence, and all report downloads. Resize the browser to a narrow viewport and check the mobile navigation and forms.
