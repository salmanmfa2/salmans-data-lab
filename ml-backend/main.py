from __future__ import annotations

import os
import platform
from typing import Any, Dict, List, Optional

import sklearn
import xgboost
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ml_engine import run_supervised_training
from model_registry import delete_model, get_model_file_path, list_models

app = FastAPI(title="Salman's Data Lab Local ML Sidecar", version="0.1.0")

_extra_origins = [
    o.strip().rstrip("/")
    for o in os.getenv("CORS_ORIGINS", "").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "http://127.0.0.1:4173",
        "http://localhost:4173",
        *_extra_origins,
    ],
    allow_origin_regex=r"^https://([a-z0-9-]+\.)?pages\.dev$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TrainRequest(BaseModel):
    datasetName: str = "Dataset"
    rows: List[Dict[str, Any]]
    task: str = Field(pattern="^(regression|classification)$")
    targetColumn: str
    featureColumns: List[str]
    featureLabels: Optional[Dict[str, str]] = None
    algorithms: List[str]
    testSize: float = 0.2
    randomState: int = 42
    hyperparameters: Optional[Dict[str, Any]] = None
    saveBestModel: bool = True
    modelName: Optional[str] = None


@app.get("/api/ml/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "python": platform.python_version(),
        "sklearn": sklearn.__version__,
        "xgboost": xgboost.__version__,
        "savedModelCount": len(list_models()),
    }


@app.post("/api/ml/train")
def train_models(req: TrainRequest) -> Dict[str, Any]:
    try:
        return run_supervised_training(req.model_dump())
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    except Exception as err:
        raise HTTPException(status_code=500, detail=f"Training failed: {err}") from err


@app.get("/api/ml/models")
def get_models() -> Dict[str, Any]:
    return {"models": list_models()}


@app.get("/api/ml/models/{model_id}/download")
def download_model(model_id: str) -> FileResponse:
    try:
        path, meta = get_model_file_path(model_id)
    except (ValueError, FileNotFoundError) as err:
        raise HTTPException(status_code=404, detail=str(err)) from err
    return FileResponse(
        path=str(path),
        filename=meta.get("fileName") or path.name,
        media_type="application/octet-stream",
    )


@app.delete("/api/ml/models/{model_id}")
def remove_model(model_id: str) -> Dict[str, Any]:
    try:
        ok = delete_model(model_id)
    except ValueError as err:
        raise HTTPException(status_code=400, detail=str(err)) from err
    if not ok:
        raise HTTPException(status_code=404, detail="Model not found.")
    return {"ok": True}
