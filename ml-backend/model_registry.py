from __future__ import annotations

import json
import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "saved_models"
SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")


def ensure_models_dir() -> Path:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    return MODELS_DIR


def validate_model_id(model_id: str) -> str:
    if not SAFE_ID_RE.match(model_id):
        raise ValueError("Invalid model ID.")
    return model_id


def make_model_id(prefix: str = "mdl") -> str:
    ts = time.strftime("%Y%m%d_%H%M%S")
    return f"{prefix}_{ts}_{uuid.uuid4().hex[:6]}"


def save_trained_model(bundle: Any, meta: Dict[str, Any], ext: str = "joblib") -> Dict[str, Any]:
    ensure_models_dir()
    model_id = validate_model_id(meta.get("id") or make_model_id())
    clean_ext = ext.lstrip(".") or "joblib"
    artifact_path = MODELS_DIR / f"{model_id}.{clean_ext}"
    meta_path = MODELS_DIR / f"{model_id}.meta.json"

    joblib.dump(bundle, artifact_path)
    full_meta = {
        **meta,
        "id": model_id,
        "format": clean_ext,
        "fileName": artifact_path.name,
        "sizeBytes": artifact_path.stat().st_size,
        "createdAt": meta.get("createdAt") or int(time.time() * 1000),
    }
    meta_path.write_text(json.dumps(full_meta, indent=2), encoding="utf-8")
    return full_meta


def list_models() -> List[Dict[str, Any]]:
    ensure_models_dir()
    items: List[Dict[str, Any]] = []
    for meta_file in MODELS_DIR.glob("*.meta.json"):
        try:
            data = json.loads(meta_file.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("id"):
                items.append(data)
        except Exception:
            continue
    items.sort(key=lambda x: x.get("createdAt", 0), reverse=True)
    return items


def load_model_bundle(model_id: str) -> Tuple[Any, Dict[str, Any]]:
    valid_id = validate_model_id(model_id)
    meta_path = MODELS_DIR / f"{valid_id}.meta.json"
    if not meta_path.exists():
        raise FileNotFoundError(f"Model '{valid_id}' not found.")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    file_name = meta.get("fileName") or f"{valid_id}.joblib"
    artifact_path = (MODELS_DIR / file_name).resolve()
    if MODELS_DIR.resolve() not in artifact_path.parents or not artifact_path.exists():
        raise FileNotFoundError(f"Artifact file for model '{valid_id}' missing.")
    bundle = joblib.load(artifact_path)
    return bundle, meta


def get_model_file_path(model_id: str) -> Tuple[Path, Dict[str, Any]]:
    valid_id = validate_model_id(model_id)
    meta_path = MODELS_DIR / f"{valid_id}.meta.json"
    if not meta_path.exists():
        raise FileNotFoundError(f"Model '{valid_id}' not found.")
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    file_name = meta.get("fileName") or f"{valid_id}.joblib"
    artifact_path = (MODELS_DIR / file_name).resolve()
    if MODELS_DIR.resolve() not in artifact_path.parents or not artifact_path.exists():
        raise FileNotFoundError(f"Artifact file for model '{valid_id}' missing.")
    return artifact_path, meta


def delete_model(model_id: str) -> bool:
    valid_id = validate_model_id(model_id)
    meta_path = MODELS_DIR / f"{valid_id}.meta.json"
    deleted = False
    if meta_path.exists():
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            file_name = meta.get("fileName")
            if file_name:
                art = (MODELS_DIR / file_name).resolve()
                if MODELS_DIR.resolve() in art.parents and art.exists():
                    art.unlink()
                    deleted = True
        except Exception:
            pass
        meta_path.unlink(missing_ok=True)
        deleted = True
    return deleted
