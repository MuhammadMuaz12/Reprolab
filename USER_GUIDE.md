# User guide

ReproLab is a local workspace; it does not require registration. Start the frontend and API as described in [Installation](INSTALLATION.md).

## Create a project

Choose **New research project**. Enter a title and, when available, the research question, field, author, description, and notes. Edit project details from the Projects screen. Projects can be archived and restored. Deletion requires confirmation and removes only that project's managed dataset files and database records.

## Import and inspect data

Open a project and select **Import CSV**. Imports support UTF-8 CSV up to 20 MiB, 100,000 rows, and 200 columns. Add source and license information when known. ReproLab stores a managed copy of the exact uploaded bytes, records its SHA-256, and never overwrites the original source file.

Dataset inspection shows dimensions, column data types, missing counts, the first 12 rows, and numeric descriptive statistics. Missing source/license information is shown as unrecorded, not inferred.

## Configure and run an experiment

Open Experiments and choose **New experiment**. The first release supports:

- Logistic Regression.
- Linear Support Vector Classification.
- Numeric median imputation and standard scaling.
- Categorical most-frequent imputation and one-hot encoding.
- Optional single-column TF-IDF text features.
- Seeded stratified train/test split.
- Accuracy and weighted precision, recall, and F1, plus confusion matrix and classification report.

Choose a target column and provide a test split (between 5% and 50%), random seed, and model parameters. Model runs execute in a fixed worker with a 30-second limit; uploaded code is never executed. The stored run includes dataset/configuration hashes, environment versions, metrics, output artifacts, timestamps, status, and errors.

## Reproduce and verify

Use **Reproduce** to run the stored configuration again. After two successful runs, use **Verify**. The checklist reports dataset availability and fingerprint, recorded parameters/seed/preprocessing, environment versions, successful executions, metrics/artifacts, numerical agreement (default absolute tolerance `1e-8`), and configuration/environment equality.

`Verified` means every listed computational check passed for these recorded runs. It is not a claim that the experiment design is unbiased or that scientific findings are true.

## Export reports

Export JSON for complete stored report data, CSV for measured metrics by run, or PDF for a printable summary. Unknown project details are represented as “Not provided” or “Not recorded.” Reports contain only stored information; they do not generate scientific conclusions.

The Reports section also offers editable Markdown templates for project READMEs, dataset records, methodology, environment, reproducibility checks, and results/limitations.

## Data location and privacy

The database and imported file copies are stored under `backend/data` by default. Change the directory with `REPROLAB_DATA_DIR`. No data is sent to external services. Treat the storage folder as research data and back it up according to applicable consent, license, and institutional rules.
