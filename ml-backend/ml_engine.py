from __future__ import annotations

import math
import time
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    AdaBoostClassifier,
    AdaBoostRegressor,
    GradientBoostingClassifier,
    GradientBoostingRegressor,
    RandomForestClassifier,
    RandomForestRegressor,
)
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression, LogisticRegression, Ridge
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    mean_absolute_error,
    mean_squared_error,
    precision_score,
    r2_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import LabelEncoder, OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor
from xgboost import XGBClassifier, XGBRegressor

from model_registry import make_model_id, save_trained_model

ALGORITHM_LABELS: Dict[str, str] = {
    "linear": "Linear / Ridge Regression",
    "logistic": "Logistic Regression",
    "decision_tree": "Decision Tree",
    "random_forest": "Random Forest",
    "gradient_boosting": "Gradient Boosting",
    "adaboost": "AdaBoost",
    "xgboost": "XGBoost",
}

REGRESSION_ALGOS = [
    "linear",
    "decision_tree",
    "random_forest",
    "gradient_boosting",
    "adaboost",
    "xgboost",
]

CLASSIFICATION_ALGOS = [
    "logistic",
    "decision_tree",
    "random_forest",
    "gradient_boosting",
    "adaboost",
    "xgboost",
]


def safe_float(val: Any) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    if math.isnan(f) or math.isinf(f):
        return None
    return round(f, 6)


def infer_column_kinds(
    df: pd.DataFrame, feature_cols: List[str]
) -> Tuple[List[str], List[str]]:
    numeric_cols: List[str] = []
    cat_cols: List[str] = []
    for col in feature_cols:
        series = df[col]
        if pd.api.types.is_bool_dtype(series):
            cat_cols.append(col)
        elif pd.api.types.is_numeric_dtype(series):
            numeric_cols.append(col)
        else:
            coerced = pd.to_numeric(series, errors="coerce")
            non_null = series.notna().sum()
            if non_null > 0 and coerced.notna().sum() / non_null >= 0.9:
                df[col] = coerced
                numeric_cols.append(col)
            else:
                df[col] = series.where(series.notna(), np.nan).astype(object)
                cat_cols.append(col)
    return numeric_cols, cat_cols


def build_preprocessor(
    numeric_cols: List[str], cat_cols: List[str], scale_numeric: bool
) -> ColumnTransformer:
    transformers = []
    if numeric_cols:
        num_steps: List[Tuple[str, Any]] = [
            ("imputer", SimpleImputer(strategy="median"))
        ]
        if scale_numeric:
            num_steps.append(("scaler", StandardScaler()))
        transformers.append(("num", Pipeline(num_steps), numeric_cols))
    if cat_cols:
        cat_pipe = Pipeline(
            [
                ("imputer", SimpleImputer(strategy="most_frequent")),
                (
                    "ohe",
                    OneHotEncoder(
                        handle_unknown="ignore",
                        max_categories=20,
                        sparse_output=False,
                    ),
                ),
            ]
        )
        transformers.append(("cat", cat_pipe, cat_cols))
    if not transformers:
        raise ValueError("No valid feature columns available after preprocessing.")
    return ColumnTransformer(transformers=transformers, remainder="drop")


def create_estimator(
    task: str,
    algo_id: str,
    params: Dict[str, Any],
    seed: int,
    n_classes: int = 2,
) -> Tuple[Any, bool]:
    max_depth_raw = params.get("maxDepth")
    max_depth = int(max_depth_raw) if max_depth_raw not in (None, "", 0) else None
    n_estimators = max(10, min(500, int(params.get("nEstimators") or 100)))
    learning_rate = float(params.get("learningRate") or 0.1)
    alpha = float(params.get("alpha") if params.get("alpha") is not None else 1.0)
    balance = bool(params.get("balanceClasses", False))
    cw = "balanced" if balance else None

    if task == "regression":
        if algo_id == "linear":
            return (
                LinearRegression() if alpha <= 0 else Ridge(alpha=alpha, random_state=seed),
                True,
            )
        if algo_id == "decision_tree":
            return DecisionTreeRegressor(max_depth=max_depth or 6, random_state=seed), False
        if algo_id == "random_forest":
            return (
                RandomForestRegressor(
                    n_estimators=n_estimators,
                    max_depth=max_depth or 10,
                    random_state=seed,
                    n_jobs=-1,
                ),
                False,
            )
        if algo_id == "gradient_boosting":
            return (
                GradientBoostingRegressor(
                    n_estimators=n_estimators,
                    learning_rate=learning_rate,
                    max_depth=max_depth or 4,
                    random_state=seed,
                ),
                False,
            )
        if algo_id == "adaboost":
            return (
                AdaBoostRegressor(
                    n_estimators=min(n_estimators, 200),
                    learning_rate=learning_rate,
                    random_state=seed,
                ),
                False,
            )
        if algo_id == "xgboost":
            return (
                XGBRegressor(
                    n_estimators=n_estimators,
                    learning_rate=learning_rate,
                    max_depth=max_depth or 5,
                    random_state=seed,
                    n_jobs=4,
                    verbosity=0,
                ),
                False,
            )
        raise ValueError(f"Unsupported regression algorithm: {algo_id}")

    # Classification
    if algo_id == "logistic":
        return (
            LogisticRegression(max_iter=1000, class_weight=cw, random_state=seed),
            True,
        )
    if algo_id == "decision_tree":
        return (
            DecisionTreeClassifier(
                max_depth=max_depth or 6, class_weight=cw, random_state=seed
            ),
            False,
        )
    if algo_id == "random_forest":
        return (
            RandomForestClassifier(
                n_estimators=n_estimators,
                max_depth=max_depth or 10,
                class_weight=cw,
                random_state=seed,
                n_jobs=-1,
            ),
            False,
        )
    if algo_id == "gradient_boosting":
        return (
            GradientBoostingClassifier(
                n_estimators=n_estimators,
                learning_rate=learning_rate,
                max_depth=max_depth or 4,
                random_state=seed,
            ),
            False,
        )
    if algo_id == "adaboost":
        return (
            AdaBoostClassifier(
                n_estimators=min(n_estimators, 200),
                learning_rate=float(params.get("learningRate") or 0.5),
                random_state=seed,
            ),
            False,
        )
    if algo_id == "xgboost":
        return (
            XGBClassifier(
                n_estimators=n_estimators,
                learning_rate=learning_rate,
                max_depth=max_depth or 5,
                random_state=seed,
                n_jobs=4,
                verbosity=0,
                eval_metric="logloss" if n_classes == 2 else "mlogloss",
            ),
            False,
        )
    raise ValueError(f"Unsupported classification algorithm: {algo_id}")


def extract_feature_importance(
    pipeline: Pipeline, numeric_cols: List[str], cat_cols: List[str]
) -> List[Dict[str, Any]]:
    pre: ColumnTransformer = pipeline.named_steps["preprocessor"]
    est = pipeline.named_steps["estimator"]

    # Map transformed feature names back to original column name
    orig_names: List[str] = []
    for name in numeric_cols:
        orig_names.append(name)
    if cat_cols and "cat" in pre.named_transformers_:
        ohe: OneHotEncoder = pre.named_transformers_["cat"].named_steps["ohe"]
        cats = ohe.categories_
        for col, cat_vals in zip(cat_cols, cats):
            n_out = len(cat_vals)
            # When max_categories triggers, infrequent_categories_ creates 1 extra bucket
            if hasattr(ohe, "infrequent_categories_"):
                infreq = ohe.infrequent_categories_[cat_cols.index(col)]
                if infreq is not None and len(infreq) > 0:
                    n_out = n_out - len(infreq) + 1
            for _ in range(max(0, n_out)):
                orig_names.append(col)

    raw_weights: Optional[np.ndarray] = None
    is_signed = False
    if hasattr(est, "feature_importances_"):
        raw_weights = np.asarray(est.feature_importances_, dtype=float)
    elif hasattr(est, "coef_"):
        coef = np.asarray(est.coef_, dtype=float)
        if coef.ndim == 1:
            raw_weights = coef
            is_signed = True
        elif coef.shape[0] == 1:
            raw_weights = coef[0]
            is_signed = True
        else:
            raw_weights = np.mean(np.abs(coef), axis=0)
            is_signed = False

    if raw_weights is None or len(raw_weights) == 0:
        return []

    # Aggregate one-hot buckets back into parent column
    agg: Dict[str, List[float]] = {}
    for idx, w in enumerate(raw_weights):
        col_name = orig_names[idx] if idx < len(orig_names) else f"feature_{idx}"
        agg.setdefault(col_name, []).append(float(w))

    items: List[Dict[str, Any]] = []
    for col, ws in agg.items():
        if is_signed and len(ws) == 1:
            val = ws[0]
            items.append(
                {
                    "feature": col,
                    "importance": safe_float(abs(val)) or 0.0,
                    "direction": "positive" if val >= 0 else "negative",
                    "rawValue": safe_float(val),
                }
            )
        else:
            total = sum(abs(x) for x in ws)
            items.append(
                {
                    "feature": col,
                    "importance": safe_float(total) or 0.0,
                    "direction": "neutral",
                    "rawValue": safe_float(total),
                }
            )

    items.sort(key=lambda x: x["importance"], reverse=True)
    max_imp = max((x["importance"] for x in items), default=0.0)
    if max_imp > 0:
        for it in items:
            it["normalizedPct"] = round((it["importance"] / max_imp) * 100, 1)
    else:
        for it in items:
            it["normalizedPct"] = 0.0
    return items[:15]


def build_residual_histogram(residuals: np.ndarray, num_bins: int = 12) -> List[Dict[str, Any]]:
    finite = residuals[np.isfinite(residuals)]
    if len(finite) == 0:
        return []
    counts, edges = np.histogram(finite, bins=num_bins)
    bins = []
    for i in range(len(counts)):
        lo = round(float(edges[i]), 2)
        hi = round(float(edges[i + 1]), 2)
        bins.append(
            {
                "label": f"{lo:g} to {hi:g}",
                "min": lo,
                "max": hi,
                "count": int(counts[i]),
            }
        )
    return bins


def run_supervised_training(payload: Dict[str, Any]) -> Dict[str, Any]:
    rows: List[Dict[str, Any]] = payload.get("rows") or []
    task: str = payload.get("task", "regression")
    target_col: str = payload.get("targetColumn", "")
    feature_cols: List[str] = [c for c in (payload.get("featureColumns") or []) if c != target_col]
    algorithms: List[str] = payload.get("algorithms") or []
    test_size: float = float(payload.get("testSize", 0.2))
    test_size = max(0.1, min(0.4, test_size))
    random_state: int = int(payload.get("randomState", 42))
    hyperparams: Dict[str, Any] = payload.get("hyperparameters") or {}
    save_best: bool = bool(payload.get("saveBestModel", True))
    dataset_name: str = payload.get("datasetName") or "Dataset"
    model_name: Optional[str] = payload.get("modelName")
    feature_labels: Dict[str, str] = payload.get("featureLabels") or {}

    if not rows or not target_col or not feature_cols:
        raise ValueError("Provide dataset rows, a target column, and at least one feature column.")

    valid_allowed = REGRESSION_ALGOS if task == "regression" else CLASSIFICATION_ALGOS
    chosen_algos = [a for a in algorithms if a in valid_allowed]
    if not chosen_algos:
        raise ValueError(f"Select at least one supported {task} algorithm.")

    full_df = pd.DataFrame(rows)
    total_rows = len(full_df)
    if target_col not in full_df.columns:
        raise ValueError(f"Target column '{target_col}' not found in data.")

    missing_features = [c for c in feature_cols if c not in full_df.columns]
    if missing_features:
        raise ValueError(f"Missing feature columns: {', '.join(missing_features)}")

    warnings: List[str] = []

    # Prepare target & drop null target rows while preserving original row index alignment
    if task == "regression":
        y_all = pd.to_numeric(full_df[target_col], errors="coerce")
        valid_mask = y_all.notna().to_numpy()
    else:
        raw_t = full_df[target_col]
        valid_mask = (raw_t.notna() & (raw_t.astype(str).str.strip() != "")).to_numpy()

    dropped_target_rows = int(total_rows - valid_mask.sum())
    if dropped_target_rows > 0:
        warnings.append(
            f"Dropped {dropped_target_rows} row{'s' if dropped_target_rows != 1 else ''} with empty/invalid target values."
        )

    valid_indices = np.nonzero(valid_mask)[0]
    if len(valid_indices) < 10:
        raise ValueError(
            f"Need at least 10 valid rows with non-empty target values (found {len(valid_indices)})."
        )
    if len(valid_indices) < 30:
        warnings.append(
            f"Small dataset ({len(valid_indices)} valid rows) — treat evaluation scores with caution."
        )

    X_valid = full_df.iloc[valid_indices][feature_cols].copy().reset_index(drop=True)
    numeric_cols, cat_cols = infer_column_kinds(X_valid, feature_cols)
    imputed_nulls = int(X_valid.isna().sum().sum())
    if imputed_nulls > 0:
        warnings.append(
            f"Automatically imputed {imputed_nulls:,} blank feature cell{'s' if imputed_nulls != 1 else ''} (median for numbers, mode for categories)."
        )

    label_encoder: Optional[LabelEncoder] = None
    class_labels: List[str] = []
    if task == "regression":
        y_valid = y_all.iloc[valid_indices].to_numpy(dtype=float)
        stratify_arr = None
    else:
        y_str = full_df.iloc[valid_indices][target_col].astype(str).to_numpy()
        label_encoder = LabelEncoder()
        y_valid = label_encoder.fit_transform(y_str)
        class_labels = [str(c) for c in label_encoder.classes_]
        if len(class_labels) < 2:
            raise ValueError("Classification requires at least 2 distinct target classes.")
        counts = np.bincount(y_valid)
        min_count = int(counts.min())
        if min_count >= 2:
            stratify_arr = y_valid
        else:
            stratify_arr = None
            warnings.append(
                "Some classes have fewer than 2 rows — used unstratified train/test split."
            )
        ratio = counts.max() / max(1, counts.min())
        if ratio >= 4:
            warnings.append(
                f"Class imbalance detected (largest/smallest ratio ≈ {ratio:.1f}×). Consider enabling Balance Classes."
            )

    local_idx = np.arange(len(valid_indices))
    train_pos, test_pos = train_test_split(
        local_idx,
        test_size=test_size,
        random_state=random_state,
        stratify=stratify_arr,
    )
    X_train, X_test = X_valid.iloc[train_pos], X_valid.iloc[test_pos]
    y_train, y_test = y_valid[train_pos], y_valid[test_pos]

    split_by_full_idx: List[Optional[str]] = [None] * total_rows
    for p in train_pos:
        split_by_full_idx[int(valid_indices[p])] = "train"
    for p in test_pos:
        split_by_full_idx[int(valid_indices[p])] = "test"

    results: List[Dict[str, Any]] = []
    pipelines_by_algo: Dict[str, Pipeline] = {}

    for algo_id in chosen_algos:
        est, scale_num = create_estimator(
            task,
            algo_id,
            hyperparams,
            random_state,
            n_classes=max(2, len(class_labels)),
        )
        preprocessor = build_preprocessor(numeric_cols, cat_cols, scale_num)
        pipe = Pipeline([("preprocessor", preprocessor), ("estimator", est)])

        t0 = time.perf_counter()
        pipe.fit(X_train, y_train)
        train_ms = round((time.perf_counter() - t0) * 1000, 1)

        pipelines_by_algo[algo_id] = pipe
        importance = extract_feature_importance(pipe, numeric_cols, cat_cols)
        for imp_item in importance:
            imp_item["label"] = feature_labels.get(imp_item["feature"], imp_item["feature"])

        if task == "regression":
            y_train_pred = pipe.predict(X_train)
            y_test_pred = pipe.predict(X_test)
            y_all_pred = pipe.predict(X_valid)

            train_r2 = safe_float(r2_score(y_train, y_train_pred))
            test_r2 = safe_float(r2_score(y_test, y_test_pred))
            rmse = safe_float(math.sqrt(mean_squared_error(y_test, y_test_pred)))
            mae = safe_float(mean_absolute_error(y_test, y_test_pred))
            overfit = bool(
                train_r2 is not None and test_r2 is not None and (train_r2 - test_r2) > 0.18
            )

            # Up to 400 test points for Actual vs Predicted scatter
            avp_step = max(1, len(y_test) // 400)
            avp = [
                {
                    "actual": safe_float(y_test[i]),
                    "predicted": safe_float(y_test_pred[i]),
                }
                for i in range(0, len(y_test), avp_step)
            ][:400]

            test_residuals = y_test - y_test_pred
            res_bins = build_residual_histogram(test_residuals, 12)

            preds_full: List[Optional[float]] = [None] * total_rows
            resids_full: List[Optional[float]] = [None] * total_rows
            for p_idx, full_i in enumerate(valid_indices):
                pv = safe_float(y_all_pred[p_idx])
                preds_full[int(full_i)] = pv
                if pv is not None:
                    resids_full[int(full_i)] = safe_float(float(y_valid[p_idx]) - pv)

            results.append(
                {
                    "algorithm": algo_id,
                    "label": ALGORITHM_LABELS[algo_id],
                    "task": "regression",
                    "trainMs": train_ms,
                    "primaryMetricName": "Test R²",
                    "primaryScore": test_r2 if test_r2 is not None else -999.0,
                    "overfitting": overfit,
                    "metrics": {
                        "trainR2": train_r2,
                        "testR2": test_r2,
                        "rmse": rmse,
                        "mae": mae,
                    },
                    "featureImportance": importance,
                    "actualVsPredicted": avp,
                    "residualHistogram": res_bins,
                    "predictions": preds_full,
                    "residuals": resids_full,
                    "splits": split_by_full_idx,
                }
            )
        else:
            y_train_pred = pipe.predict(X_train)
            y_test_pred = pipe.predict(X_test)
            y_all_pred = pipe.predict(X_valid)

            train_acc = safe_float(accuracy_score(y_train, y_train_pred))
            test_acc = safe_float(accuracy_score(y_test, y_test_pred))
            avg_mode = "binary" if len(class_labels) == 2 else "weighted"
            f1 = safe_float(
                f1_score(
                    y_test,
                    y_test_pred,
                    average=avg_mode,
                    zero_division=0,
                )
            )
            prec = safe_float(
                precision_score(
                    y_test,
                    y_test_pred,
                    average=avg_mode,
                    zero_division=0,
                )
            )
            rec = safe_float(
                recall_score(
                    y_test,
                    y_test_pred,
                    average=avg_mode,
                    zero_division=0,
                )
            )
            overfit = bool(
                train_acc is not None and test_acc is not None and (train_acc - test_acc) > 0.15
            )

            cm = confusion_matrix(y_test, y_test_pred, labels=list(range(len(class_labels))))
            roc_auc: Optional[float] = None
            roc_pts: List[Dict[str, float]] = []
            conf_full: List[Optional[float]] = [None] * total_rows

            if hasattr(pipe, "predict_proba"):
                try:
                    all_proba = pipe.predict_proba(X_valid)
                    max_p = np.max(all_proba, axis=1)
                    for p_idx, full_i in enumerate(valid_indices):
                        conf_full[int(full_i)] = safe_float(max_p[p_idx])

                    if len(class_labels) == 2 and len(np.unique(y_test)) == 2:
                        test_proba = pipe.predict_proba(X_test)[:, 1]
                        roc_auc = safe_float(roc_auc_score(y_test, test_proba))
                        fpr, tpr, _ = roc_curve(y_test, test_proba)
                        step = max(1, len(fpr) // 50)
                        roc_pts = [
                            {
                                "fpr": round(float(fpr[i]), 4),
                                "tpr": round(float(tpr[i]), 4),
                            }
                            for i in range(0, len(fpr), step)
                        ]
                        if roc_pts[-1]["fpr"] < 1.0 or roc_pts[-1]["tpr"] < 1.0:
                            roc_pts.append({"fpr": 1.0, "tpr": 1.0})
                except Exception:
                    pass

            assert label_encoder is not None
            decoded_all = label_encoder.inverse_transform(np.asarray(y_all_pred, dtype=int))
            preds_full_cls: List[Optional[str]] = [None] * total_rows
            for p_idx, full_i in enumerate(valid_indices):
                preds_full_cls[int(full_i)] = str(decoded_all[p_idx])

            results.append(
                {
                    "algorithm": algo_id,
                    "label": ALGORITHM_LABELS[algo_id],
                    "task": "classification",
                    "trainMs": train_ms,
                    "primaryMetricName": "Test F1",
                    "primaryScore": f1 if f1 is not None else 0.0,
                    "overfitting": overfit,
                    "metrics": {
                        "trainAccuracy": train_acc,
                        "testAccuracy": test_acc,
                        "f1": f1,
                        "precision": prec,
                        "recall": rec,
                        "rocAuc": roc_auc,
                    },
                    "classLabels": class_labels,
                    "confusionMatrix": {
                        "labels": class_labels,
                        "matrix": cm.tolist(),
                    },
                    "rocCurve": roc_pts,
                    "featureImportance": importance,
                    "predictions": preds_full_cls,
                    "confidences": conf_full,
                    "splits": split_by_full_idx,
                }
            )

    results.sort(key=lambda r: r["primaryScore"], reverse=True)
    best = results[0]

    saved_model: Optional[Dict[str, Any]] = None
    if save_best and best["algorithm"] in pipelines_by_algo:
        best_algo = best["algorithm"]
        bundle = {
            "pipeline": pipelines_by_algo[best_algo],
            "task": task,
            "targetColumn": target_col,
            "featureColumns": feature_cols,
            "numericColumns": numeric_cols,
            "categoricalColumns": cat_cols,
            "classLabels": class_labels if task == "classification" else None,
            "labelEncoder": label_encoder,
        }
        auto_name = model_name.strip() if model_name and model_name.strip() else f"{dataset_name} · {target_col} ({ALGORITHM_LABELS[best_algo]})"
        saved_model = save_trained_model(
            bundle,
            {
                "id": make_model_id("mdl"),
                "name": auto_name,
                "source": "trained",
                "datasetName": dataset_name,
                "task": task,
                "algorithm": best_algo,
                "algorithmLabel": ALGORITHM_LABELS[best_algo],
                "targetColumn": target_col,
                "featureColumns": feature_cols,
                "classLabels": class_labels if task == "classification" else None,
                "primaryMetricName": best["primaryMetricName"],
                "primaryScore": best["primaryScore"],
                "metrics": best["metrics"],
                "rowCount": int(len(valid_indices)),
            },
            ext="joblib",
        )
        best["savedModelId"] = saved_model["id"]

    return {
        "task": task,
        "datasetName": dataset_name,
        "targetColumn": target_col,
        "featureColumns": feature_cols,
        "numericColumns": numeric_cols,
        "categoricalColumns": cat_cols,
        "totalRows": total_rows,
        "validRows": int(len(valid_indices)),
        "trainRows": int(len(train_pos)),
        "testRows": int(len(test_pos)),
        "droppedTargetRows": dropped_target_rows,
        "imputedNulls": imputed_nulls,
        "warnings": warnings,
        "bestAlgorithm": best["algorithm"],
        "results": results,
        "savedModel": saved_model,
    }
