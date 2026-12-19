import json
import math
import sys
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, precision_recall_fscore_support
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.svm import LinearSVC

from .config import DATA_DIR


ALLOWED_PARAMETERS = {
    "logistic_regression": {"C", "max_iter"},
    "linear_svc": {"C", "max_iter"},
}


def run_classification(csv_path: str, config: dict) -> dict:
    path = Path(csv_path).resolve()
    datasets_dir = (DATA_DIR / "datasets").resolve()
    if path.parent != datasets_dir or path.suffix.lower() != ".csv":
        raise ValueError("The dataset file is outside managed storage.")

    algorithm = config["algorithm"]
    parameters = config.get("parameters", {})
    if set(parameters) - ALLOWED_PARAMETERS[algorithm]:
        raise ValueError("Unsupported model parameter.")
    if "C" in parameters and not 0.0001 <= float(parameters["C"]) <= 10000:
        raise ValueError("Model parameter C must be between 0.0001 and 10000.")
    if "max_iter" in parameters and not 50 <= int(parameters["max_iter"]) <= 10000:
        raise ValueError("Model parameter max_iter must be between 50 and 10000.")

    with warnings.catch_warnings(record=True) as captured:
        warnings.simplefilter("always")
        frame = pd.read_csv(path, encoding="utf-8-sig")
        if frame.empty or len(frame) > 50000 or len(frame.columns) > 100:
            raise ValueError("Experiments require 1-50,000 rows and no more than 100 columns.")
        target = config["target_column"]
        if target not in frame.columns:
            raise ValueError(f"Target column '{target}' was not found in the dataset.")
        frame = frame.dropna(subset=[target])
        labels = frame[target].astype(str)
        if labels.nunique() < 2:
            raise ValueError("Classification requires at least two target classes.")
        counts = labels.value_counts()
        if int(counts.min()) < 2:
            raise ValueError("Every target class needs at least two rows for a train/test split.")

        text_column = config.get("text_column")
        if text_column:
            if text_column not in frame.columns or text_column == target:
                raise ValueError("Choose a valid text feature column different from the target.")
            features = frame[text_column].fillna("").astype(str)
            vectorizer = TfidfVectorizer(max_features=10000, ngram_range=(1, 2))
            model_input = Pipeline([("tfidf", vectorizer)])
        else:
            features = frame.drop(columns=[target])
            if features.shape[1] == 0:
                raise ValueError("At least one feature column is required.")
            numeric = features.select_dtypes(include=["number"]).columns.tolist()
            categorical = [column for column in features.columns if column not in numeric]
            transformers = []
            if numeric:
                transformers.append(("numeric", Pipeline([
                    ("imputer", SimpleImputer(strategy="median")),
                    ("scale", StandardScaler()),
                ]), numeric))
            if categorical:
                transformers.append(("categorical", Pipeline([
                    ("imputer", SimpleImputer(strategy="most_frequent")),
                    ("encode", OneHotEncoder(handle_unknown="ignore", max_categories=100)),
                ]), categorical))
            model_input = ColumnTransformer(transformers, remainder="drop")

        seed = int(config["random_seed"])
        test_size = float(config["test_size"])
        test_rows = math.ceil(len(labels) * test_size)
        if test_rows < labels.nunique() or len(labels) - test_rows < labels.nunique():
            raise ValueError("The chosen test split leaves too few rows to represent every target class.")
        x_train, x_test, y_train, y_test = train_test_split(
            features,
            labels,
            test_size=test_size,
            random_state=seed,
            stratify=labels,
        )
        if algorithm == "logistic_regression":
            estimator = LogisticRegression(
                C=float(parameters.get("C", 1.0)),
                max_iter=int(parameters.get("max_iter", 1000)),
                random_state=seed,
            )
        else:
            estimator = LinearSVC(
                C=float(parameters.get("C", 1.0)),
                max_iter=int(parameters.get("max_iter", 2000)),
                random_state=seed,
            )
        pipeline = Pipeline([("features", model_input), ("classifier", estimator)])
        pipeline.fit(x_train, y_train)
        predictions = pipeline.predict(x_test)
        precision, recall, f1, _ = precision_recall_fscore_support(
            y_test, predictions, average="weighted", zero_division=0
        )
        labels_order = sorted(labels.unique().tolist())
        matrix = confusion_matrix(y_test, predictions, labels=labels_order)
        metrics = {
            "accuracy": float(accuracy_score(y_test, predictions)),
            "precision_weighted": float(precision),
            "recall_weighted": float(recall),
            "f1_weighted": float(f1),
        }
        artifacts = {
            "confusion_matrix": {
                "labels": labels_order,
                "values": matrix.astype(int).tolist(),
            },
            "classification_report": classification_report(
                y_test, predictions, labels=labels_order, output_dict=True, zero_division=0
            ),
            "train_rows": int(len(x_train)),
            "test_rows": int(len(x_test)),
            "warnings": [str(item.message) for item in captured],
        }
    return {
        "metrics": metrics,
        "artifacts": artifacts,
        "environment": {
            "python": sys.version.split()[0],
            "pandas": pd.__version__,
            "numpy": np.__version__,
            "scikit_learn": sklearn.__version__,
        },
    }


def main():
    try:
        request = json.load(sys.stdin)
        result = run_classification(request["csv_path"], request["config"])
        print(json.dumps({"ok": True, **result}, allow_nan=False))
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
