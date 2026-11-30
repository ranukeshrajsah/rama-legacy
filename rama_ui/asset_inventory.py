"""Read-only discovery of local transformer and checkpoint artifacts."""
from __future__ import annotations

import json
import os
from pathlib import Path


IGNORED_DIRECTORIES = {
    ".git", ".venv", "venv", "__pycache__", ".cache", "node_modules", "rama_bin",
    "site-packages", "dist-packages",
}
WEIGHT_NAMES = (
    "model.safetensors", "pytorch_model.bin", "model.safetensors.index.json",
    "pytorch_model.bin.index.json",
)


def _json(path: Path) -> dict:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return {}
    return value if isinstance(value, dict) else {}


def _weight_status(folder: Path, config: dict) -> tuple[bool, int, str]:
    total = 0
    found = False
    for name in WEIGHT_NAMES:
        path = folder / name
        if not path.is_file():
            continue
        found = True
        if path.name.endswith(".index.json"):
            index = _json(path)
            shards = set(index.get("weight_map", {}).values())
            if not shards or not all((folder / shard).is_file() for shard in shards):
                return False, 0, "Missing or incomplete weight shards"
            total += sum((folder / shard).stat().st_size for shard in shards)
        else:
            total += path.stat().st_size
    if not found:
        return False, 0, "Model configuration found; weight files missing"
    model_type = str(config.get("model_type") or "unknown")
    architectures = config.get("architectures", [])
    if isinstance(architectures, str):
        architectures = [architectures]
    architecture = ", ".join(str(item) for item in architectures) or "architecture not declared"
    return True, total, f"{model_type} · {architecture}"


def scan_local_assets(root: str | Path) -> list[dict]:
    """List local HF models, PEFT adapters and Rama scratch checkpoints.

    This function only reads metadata and file sizes. It does not load, edit,
    link, move, or unload model files.
    """
    base = Path(root).expanduser().resolve()
    if not base.is_dir():
        raise FileNotFoundError(f"Folder not found: {base}")

    candidates: list[Path] = []
    for current, directories, files in os.walk(base):
        directories[:] = sorted(name for name in directories if name not in IGNORED_DIRECTORIES)
        folder = Path(current)
        names = set(files)
        if "config.json" in names and any(name in names for name in WEIGHT_NAMES):
            candidates.append(folder)
        if "adapter_config.json" in names and any(name in names for name in
                                                   ("adapter_model.safetensors", "adapter_model.bin")):
            candidates.append(folder)
        if "checkpoint.json" in names and "model.safetensors" in names:
            candidates.append(folder)

    assets: list[dict] = []
    seen: set[tuple[str, str]] = set()
    for folder in candidates:
        key = (str(folder), "")
        if key in seen:
            continue
        seen.add(key)
        model_config = _json(folder / "config.json")
        adapter_config = _json(folder / "adapter_config.json")
        scratch_metadata = _json(folder / "checkpoint.json")
        if adapter_config:
            kind = "LoRA adapter"
            base_model = str(adapter_config.get("base_model_name_or_path") or
                             _json(folder / "run_config.json").get("base_model_id") or "Base model not recorded")
            weight = folder / "adapter_model.safetensors"
            if not weight.is_file():
                weight = folder / "adapter_model.bin"
            size = weight.stat().st_size if weight.is_file() else 0
            family = f"Base: {base_model}"
            status = "Adapter files present · base-model compatibility not checked"
        elif scratch_metadata:
            kind = "Rama scratch checkpoint"
            model_settings = scratch_metadata.get("model_config", {})
            if not isinstance(model_settings, dict):
                model_settings = {}
            family = f"Rama scratch · {model_settings.get('n_layers', '?')} layers"
            weight = folder / "model.safetensors"
            size = weight.stat().st_size if weight.is_file() else 0
            status = "Checkpoint metadata present · load not attempted"
        else:
            kind = "Hugging Face transformer"
            complete, size, family = _weight_status(folder, model_config)
            status = "Configuration and weights found · compatibility not checked" if complete else family
        architectures = model_config.get("architectures", [])
        if isinstance(architectures, str):
            architectures = [architectures]
        assets.append({
            "name": folder.name,
            "kind": kind,
            "family": family,
            "path": str(folder),
            "size_bytes": size,
            "status": status,
            "model_type": model_config.get("model_type"),
            "architecture": architectures,
            "context_length": model_config.get("max_position_embeddings") or
                              model_config.get("max_sequence_length"),
            "dtype": model_config.get("torch_dtype"),
            "base_model": adapter_config.get("base_model_name_or_path"),
        })
    assets.sort(key=lambda item: (item["kind"], item["name"].casefold(), item["path"].casefold()))
    return assets


def format_size(size: int) -> str:
    value = float(size)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if value < 1024 or unit == "TB":
            return f"{value:.1f} {unit}" if unit != "B" else f"{int(value)} B"
        value /= 1024
    return f"{value:.1f} TB"
