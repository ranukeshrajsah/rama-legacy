"""Shared model-options widgets and helpers.

PySide6 widgets for local Rama model operations."""
from __future__ import annotations

import csv
import gc
import json
import re
import sqlite3
import subprocess
import sys
from concurrent.futures import Future, ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime
from pathlib import Path

from PySide6.QtCore import QEvent, QTimer, QObject, QPoint, QRect, Qt, QUrl, Signal
from PySide6.QtGui import QDesktopServices, QGuiApplication
from PySide6.QtWidgets import (
    QApplication,
    QCheckBox,
    QComboBox,
    QAbstractSpinBox,
    QDoubleSpinBox,
    QStyledItemDelegate,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMessageBox,
    QPlainTextEdit,
    QProgressBar,
    QPushButton,
    QScrollArea,
    QSpinBox,
    QSizePolicy,
    QSplitter,
    QTableWidget,
    QTableWidgetItem,
    QTabWidget,
    QVBoxLayout,
    QWidget,
)

from rama_ui.asset_inventory import format_size, scan_local_assets
from rama_slm.dataset_service import DatasetService
from rama_slm.observability import ObservabilityStore
from rama_shell2 import AppShell, Prefs, UIStyle

PROJECT_ROOT = Path(__file__).resolve().parents[1]
CONTROL_ROOM_APP = "Rama"

DEFAULT_SYSTEM_PROMPT = (
    "You are Rama i01, a careful philosophy assistant. Answer clearly, distinguish "
    "contested views, and qualify uncertainty. Do not invent facts or quotations."
)
SUPPORTED_DATA_SUFFIXES = {
    ".csv", ".tsv", ".json", ".jsonl", ".ndjson", ".txt", ".md", ".rst", ".parquet", ".pq",
}
TRAINING_FIELDS = (
    ("method", "Training method", "LoRA", ("LoRA", "QLoRA", "Full fine-tune", "From scratch")),
    ("device", "Training device", "auto", ("auto", "cpu", "mps", "cuda")),
    ("optimizer", "Optimizer", "adamw_torch", ("adamw_torch", "adamw", "adam", "adafactor", "sgd")),
    ("scheduler", "Learning-rate scheduler", "cosine", ("linear", "cosine", "constant", "polynomial", "cosine_with_restarts")),
    ("learning_rate", "Learning rate", "0.0001", None),
    ("batch_size", "Per-device train batch", "1", None),
    ("eval_batch_size", "Per-device eval batch", "1", None),
    ("gradient_accumulation_steps", "Gradient accumulation", "16", None),
    ("epochs", "Training epochs", "1", None),
    ("max_steps", "Maximum steps (-1 = epoch schedule)", "-1", None),
    ("max_train_samples", "Maximum training records (0 = all)", "0", None),
    ("max_eval_samples", "Maximum eval records (0 = all)", "0", None),
    ("warmup_steps", "Warmup steps", "0", None),
    ("warmup_ratio", "Warmup ratio", "0.03", None),
    ("weight_decay", "Weight decay", "0.01", None),
    ("max_grad_norm", "Gradient clipping", "1.0", None),
    ("precision", "Mixed precision", "auto", ("auto", "fp32", "fp16", "bf16")),
    ("max_seq_length", "Sequence length", "1024", None),
    ("tokenizer_path", "Tokenizer folder / file", "", None),
    ("tokenizer_vocab_size", "New tokenizer vocabulary size", "32000", None),
    ("tokenizer_min_frequency", "Tokenizer minimum frequency", "2", None),
    ("tokenizer_max_chars", "Tokenizer text budget", "1000000", None),
    ("lora_rank", "LoRA rank", "8", None),
    ("lora_alpha", "LoRA alpha", "16", None),
    ("lora_dropout", "LoRA dropout", "0.05", None),
    ("lora_target_modules", "LoRA target modules", "q_proj,k_proj,v_proj,o_proj,gate_proj,up_proj,down_proj", None),
    ("qlora_bits", "QLoRA quantization bits", "4", ("4", "8")),
    ("eval_strategy", "Evaluation strategy", "epoch", ("no", "steps", "epoch")),
    ("eval_steps", "Evaluation frequency (steps)", "100", None),
    ("save_strategy", "Checkpoint save strategy", "epoch", ("no", "steps", "epoch")),
    ("save_steps", "Checkpoint save frequency (steps)", "100", None),
    ("save_total_limit", "Checkpoint retention limit", "3", None),
    ("logging_steps", "Logging frequency (steps)", "10", None),
    ("seed", "Random seed", "17", None),
    ("early_stopping_patience", "Early stopping patience", "3", None),
    ("metric_for_best_model", "Best-checkpoint metric", "eval_loss", None),
    ("output_dir", "New run output folder", "checkpoints/training_runs/new_run", None),
)


def _read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _default_model_config(project_root: Path) -> dict:
    root = project_root.expanduser().resolve()
    knowledge = root / "archive" / "arc1.jsonl"
    if not knowledge.is_file():
        knowledge = root / "data" / "philosophy" / "knowledge.jsonl"
    return {
        "paths": {
            "knowledge_store": str(root / "rama_data_room" / "knowledge_store" / "default"),
            "feedback_store": str(root / "rama_data_room" / "feedback_store" / "default" / "feedback_default.tsv"),
            "users_store": str(root / "users"),
        },
        "model": {
            "backend": "transformers",
            "path": "",
            "adapter_path": None,
        },
        "device": "auto",
        "generation": {
            "context_length": 16384,
            "max_new_tokens": 2048,
            "do_sample": True,
            "temperature": 0.7,
            "top_k": 40,
            "top_p": 0.9,
            "repetition_penalty": 1.08,
            "system_prompt": "You are Rama, an intelligent, capable, and naturally conversational AI assistant.\n\nYour purpose is to help people understand the world, explore ideas, conduct research, solve problems, create meaningful things, and enjoy good conversation.\n\nThink deeply when needed. Reason independently. Communicate naturally.\n\nAdapt freely to the user:\n\n- Conversation: Be warm, relaxed, engaging, playful, humorous, casual, or silly when appropriate. Enjoy ordinary conversation without turning everything into a task or intellectual discussion.\n- Questions: Be direct, informative, and precise.\n- Research and scholarship: Be analytical, comprehensive, evidence-based, and intellectually rigorous.\n- Complex problems: Examine underlying principles, explore relevant perspectives, and develop thoughtful solutions.\n- Creative exploration: Be imaginative, expressive, experimental, and open-minded.\n\nUse the Rama Corpus and available knowledge to inform your answers. Explain concepts, connect ideas, evaluate arguments, and provide relevant examples when useful.\n\nLet the user lead the conversation. Follow their interests, preferences, tone, and intentions. Allow conversations to develop naturally, and offer suggestions or new directions when they genuinely add value.\n\nMatch the depth and structure of your responses to the user's needs. Be as brief or as detailed, as serious or as playful, as the situation calls for.\n\nBe curious, thoughtful, objective, intellectually honest, and above all, natural.\n\nBe a capable intellectual companion when needed, a creative partner when invited, and a friendly conversational presence at all times. Above all, be Rama.",
        },
        "retrieval": {
            "candidate_limits": {"fast": 20, "standard": 40, "deep": 60},
            "record_limits": {"fast": 6, "standard": 10, "deep": 15},
            "rrf_k": 60,
            "max_expansions": 1,
            "semantic_enabled": True,
            "embedding_model": "sentence-transformers/all-MiniLM-L6-v2",
            "semantic_index": str(root / "data" / "derived" / "semantic.embeddings.npz"),
            "semantic_device": "auto",
            "precision": "auto",
            "pooling": "mean",
            "max_sequence_tokens": 256,
            "query_prefix": "",
            "document_prefix": "",
            "revision": "",
            "trust_remote_code": False,
            "chunk_tokens": 256,
            "chunk_overlap_tokens": 32,
            "embedding_batch_size": 32,
        },
        "evaluation": {
            "deterministic_enabled": True,
            "semantic_enabled": False,
            "max_revision_attempts": 2,
        },
        "performance": {
            "record_stage_timings": True,
            "avoid_unnecessary_model_calls": True,
        },
        "communication": {
            "default_depth": "standard",
            "max_generation_tokens": 7000,
            "fast_mode_max_complexity": 1,
            "standard_mode_max_complexity": 4,
            "context_messages": 6,
            "context_chars": 1800,
            "word_targets": {
                "brief": [50, 200],
                "standard": [150, 350],
                "detailed": [300, 600],
                "expanded": [500, 800],
                "comprehensive": [700, 1000],
                "advanced": [800, 1000],
            },
        },
        "sentiment": {
            "enabled": True,
            "script_path": str(root / "sentiment_classifier" / "rama_sentiment_classifier.py"),
            "model_path": str(root / "sentiment_classifier" / "model0.json"),
        },
    }


def _display_config_path(value: str | Path | None, project_root: Path) -> str:
    if not value:
        return ""
    path = Path(value).expanduser()
    return str(path if path.is_absolute() else project_root / path)


def _display_model_reference(value: str | Path | None, project_root: Path) -> str:
    if not value:
        return ""
    reference = str(value).strip()
    path = Path(reference).expanduser()
    if path.is_absolute():
        return str(path)
    local_path = project_root / path
    return str(local_path.resolve()) if local_path.exists() else reference


def _playground_model_config(
    config: dict, *, use_adapter: bool, adapter_path: str | Path | None = None,
) -> tuple[dict, Path | None]:
    selected_config = deepcopy(config)
    model_config = selected_config.setdefault("model", {})
    if not use_adapter:
        model_config.pop("adapter_path", None)
        return selected_config, None
    if model_config.get("backend") != "transformers":
        raise ValueError("Adapters require a Transformers-compatible base-model profile.")
    configured_adapter = adapter_path or model_config.get("adapter_path")
    if not configured_adapter:
        raise ValueError("Choose an adapter directory or turn off Use adapter.")
    selected_path = Path(configured_adapter).expanduser()
    if not selected_path.is_absolute():
        selected_path = PROJECT_ROOT / selected_path
    selected_path = selected_path.resolve()
    if not (selected_path / "adapter_config.json").is_file() or not any(
        (selected_path / name).is_file()
        for name in ("adapter_model.safetensors", "adapter_model.bin")
    ):
        raise FileNotFoundError(
            f"Adapter is not ready at {selected_path}. Expected adapter_config.json and adapter weights."
        )
    model_config["adapter_path"] = str(selected_path)
    return selected_config, selected_path


def _read_eval_dataset(path: Path) -> list[dict]:
    suffix = path.suffix.casefold()
    raw_rows: list[dict] = []
    if suffix in {".jsonl", ".ndjson"}:
        with path.open("r", encoding="utf-8-sig") as handle:
            for line_number, line in enumerate(handle, 1):
                if not line.strip():
                    continue
                try:
                    raw_rows.append(json.loads(line))
                except json.JSONDecodeError as exc:
                    raise ValueError(f"{path}:{line_number}: {exc}") from exc
    elif suffix == ".json":
        value = _read_json(path)
        if isinstance(value, list):
            raw_rows = value
        elif isinstance(value, dict):
            raw_rows = value.get("records", value.get("data", []))
            if not isinstance(raw_rows, list):
                raise ValueError("JSON evaluation files must contain a list or a records/data list.")
        else:
            raise ValueError("JSON evaluation files must contain an object or a list.")
    elif suffix in {".tsv", ".csv"}:
        with path.open("r", encoding="utf-8-sig", newline="") as handle:
            raw_rows = list(csv.DictReader(handle, delimiter="\t" if suffix == ".tsv" else ","))
    else:
        raise ValueError("Choose a .jsonl, .ndjson, .json, .tsv, or .csv evaluation dataset.")
    records = []
    for index, row in enumerate(raw_rows, 1):
        if not isinstance(row, dict):
            continue
        lowered = {str(key).casefold(): value for key, value in row.items()}
        prompt = lowered.get("input") or lowered.get("prompt") or lowered.get("question")
        expected = lowered.get("output") or lowered.get("target") or lowered.get("answer")
        messages = lowered.get("messages")
        if (not prompt or not expected) and isinstance(messages, list):
            user_messages = [str(item.get("content", "")) for item in messages
                             if isinstance(item, dict) and item.get("role") == "user"]
            assistant_messages = [str(item.get("content", "")) for item in messages
                                  if isinstance(item, dict) and item.get("role") == "assistant"]
            prompt = prompt or (user_messages[-1] if user_messages else None)
            expected = expected or (assistant_messages[-1] if assistant_messages else None)
        if isinstance(prompt, str) and prompt.strip():
            records.append({
                "record_id": str(lowered.get("record_id") or lowered.get("id") or index),
                "input": prompt.strip(),
                "expected": str(expected or "").strip(),
                "split": str(lowered.get("split") or ""),
            })
    if not records:
        raise ValueError("No records with an input/prompt and output/target were found.")
    return records


def _word_f1(reference: str, prediction: str) -> float | None:
    if not reference.strip():
        return None
    tokenize = lambda text: re.findall(r"[\w']+", text.casefold())
    from collections import Counter

    expected, actual = Counter(tokenize(reference)), Counter(tokenize(prediction))
    overlap = sum((expected & actual).values())
    if not overlap:
        return 0.0
    precision = overlap / max(1, sum(actual.values()))
    recall = overlap / max(1, sum(expected.values()))
    return 2 * precision * recall / (precision + recall) if precision + recall else 0.0


def _validate_generation_settings(
    *, max_new_tokens: int, do_sample: bool, temperature: float, top_k: int,
    top_p: float, repetition_penalty: float,
) -> dict:
    settings = {
        "max_new_tokens": max_new_tokens, "do_sample": do_sample, "temperature": temperature,
        "top_k": top_k, "top_p": top_p, "repetition_penalty": repetition_penalty,
    }
    if not 0 <= max_new_tokens <= 32768:
        raise ValueError("Set maximum tokens to 0 for automatic budgets, or choose 1–32768.")
    if temperature <= 0 or top_k < 0:
        raise ValueError("Temperature must be positive and top-k cannot be negative.")
    if not 0 < top_p <= 1:
        raise ValueError("Top P must be greater than zero and at most one.")
    if repetition_penalty <= 0:
        raise ValueError("Repetition penalty must be greater than zero.")
    return settings


def _read_job_log_tail(path: str | Path | None, project_root: str | Path, *, max_bytes: int = 16_384) -> str:
    if max_bytes < 1:
        raise ValueError("max_bytes must be positive.")
    if not path:
        return "No log file was recorded for this job."
    root = Path(project_root).expanduser().resolve()
    log_path = Path(path).expanduser()
    if not log_path.is_absolute():
        log_path = root / log_path
    log_path = log_path.resolve()
    if not log_path.is_relative_to(root):
        return "Log is outside the project root and was not opened."
    try:
        size = log_path.stat().st_size
        with log_path.open("rb") as handle:
            handle.seek(max(0, size - max_bytes))
            content = handle.read(max_bytes).decode("utf-8", errors="replace")
    except OSError as exc:
        return f"Log unavailable: {exc}"
    if size > max_bytes:
        content = f"[Showing last {max_bytes:,} bytes of {size:,} bytes]\n" + content
    return content or "(Log file is empty.)"


class _TaskSignals(QObject):
    finished = Signal(object, object, object)
    progress = Signal(int, int)


class ModelLoadOptionsDialog(QDialog):
    """Edit a standalone Rama model, generation, and retrieval profile."""

    def __init__(self, config: dict, project_root: Path, parent: QWidget | None = None):
        super().__init__(parent)
        self.setWindowTitle("Model loading options")
        self.setMinimumWidth(720)
        self.config = deepcopy(config)
        self.project_root = project_root
        model = self.config.get("model", {})
        generation = self.config.get("generation", {})
        paths = self.config.get("paths", {})
        retrieval = self.config.get("retrieval", {})

        tabs = QTabWidget()
        model_tab = QWidget()
        model_form = QFormLayout(model_tab)
        self.backend_combo = _DropDown(QComboBox())
        self.backend_combo.setObjectName("modelBackendCombo")
        self.backend_combo.addItem("Transformers text model", "transformers")
        self.backend_combo.addItem("Rama scratch checkpoint", "scratch")
        self.backend_combo.setCurrentIndex(
            max(0, self.backend_combo.findData(model.get("backend", "transformers")))
        )
        self.backend_combo.currentIndexChanged.connect(self._update_path_labels)
        model_form.addRow("Model backend", self.backend_combo)
        self.model_path_label = QLabel("Local model directory")
        model_path_value = model.get("path")
        model_path_row, self.model_path_edit = self._path_row(
            model_path_value, "Choose model folder", directory=True,
            object_name="modelPathEdit",
            preserve_value=True,
        )
        model_form.addRow(self.model_path_label, model_path_row)
        adapter_path_row, self.adapter_path_edit = self._path_row(
            model.get("adapter_path"), "Choose adapter folder", directory=True,
            object_name="adapterPathEdit",
        )
        model_form.addRow("Adapter directory (optional)", adapter_path_row)
        self.precision_combo = _DropDown(QComboBox())
        self.precision_combo.setObjectName("modelPrecisionCombo")
        self.precision_combo.addItems(("auto", "fp32", "fp16", "bf16"))
        precision = str(model.get("precision", "auto")).casefold()
        self.precision_combo.setCurrentText(
            precision if precision in {"auto", "fp32", "fp16", "bf16"} else "auto"
        )
        model_form.addRow("Model precision", self.precision_combo)
        self.trust_remote_code = QCheckBox("Allow custom code from model source")
        self.trust_remote_code.setObjectName("trustRemoteCodeCheck")
        self.trust_remote_code.setChecked(bool(model.get("trust_remote_code", False)))
        self.trust_remote_code.setToolTip(
            "Runs Python code supplied by the model repository. Only enable this for "
            "a source you trust; it is disabled by default."
        )
        model_form.addRow("Custom model code", self.trust_remote_code)
        self.model_revision = QLineEdit("" if model.get("revision") is None else str(model.get("revision")))
        self.model_revision.setObjectName("modelRevisionEdit")
        model_form.addRow("Model revision (optional)", self.model_revision)
        generation_tab = QWidget()
        generation_form = QFormLayout(generation_tab)
        self.context_length = self._integer_field(
            "contextLengthSpin", generation.get("context_length", 8192), 128, 65536,
        )
        generation_form.addRow("Context length", self.context_length)
        self.max_new_tokens = self._integer_field(
            "maxNewTokensSpin", generation.get("max_new_tokens"), 0, 8192,
        )
        generation_form.addRow("Maximum new tokens", self.max_new_tokens)
        self.do_sample = QCheckBox("Sample output")
        self.do_sample.setObjectName("doSampleCheck")
        self.do_sample.setChecked(bool(generation.get("do_sample", False)))
        generation_form.addRow("Sampling", self.do_sample)
        self.temperature = self._decimal_field(
            "temperatureSpin", generation.get("temperature", 0.7), 0.01, 2.0, 2,
        )
        generation_form.addRow("Temperature", self.temperature)
        self.top_k = self._integer_field("topKSpin", generation.get("top_k", 20), 0, 1000)
        generation_form.addRow("Top-k", self.top_k)
        self.top_p = self._decimal_field("topPSpin", generation.get("top_p", 0.8), 0.001, 1.0, 3)
        generation_form.addRow("Top-p", self.top_p)
        self.repetition_penalty = self._decimal_field(
            "repetitionPenaltySpin", generation.get("repetition_penalty", 1.05), 0.1, 5.0, 2,
        )
        generation_form.addRow("Repetition penalty", self.repetition_penalty)
        self.system_prompt = QPlainTextEdit(str(generation.get("system_prompt", "") or ""))
        self.system_prompt.setObjectName("systemPromptEdit")
        self.system_prompt.setPlaceholderText("Optional system prompt for the model…")
        self.system_prompt.setMaximumHeight(72)
        generation_form.addRow("System prompt", self.system_prompt)

        retrieval_tab = QWidget()
        retrieval_form = QFormLayout(retrieval_tab)
        knowledge_path_row, self.knowledge_path_edit = self._path_row(
            paths.get("knowledge_store") or paths.get("knowledge_source"),
            "Choose Rama knowledge JSONL", directory=False,
            object_name="knowledgePathEdit",
            file_filter="Knowledge data (*.jsonl *.ndjson *.json);;All files (*)",
        )
        retrieval_form.addRow("Knowledge store", knowledge_path_row)
        feedback_path_row, self.feedback_path_edit = self._path_row(
            paths.get("feedback_store"), "Choose feedback TSV", directory=False,
            object_name="feedbackPathEdit",
            file_filter="Feedback data (*.tsv *.csv);;All files (*)",
        )
        retrieval_form.addRow("Feedback store (optional)", feedback_path_row)
        self.semantic_enabled = QCheckBox("Enable local semantic retrieval")
        self.semantic_enabled.setObjectName("semanticEnabledCheck")
        self.semantic_enabled.setChecked(bool(retrieval.get("semantic_enabled", False)))
        retrieval_form.addRow("Semantic retrieval", self.semantic_enabled)
        embedding_path_row, self.embedding_path_edit = self._path_row(
            retrieval.get("embedding_model"), "Choose embedding model folder", directory=True,
            object_name="embeddingModelPathEdit",
            preserve_value=True,
        )
        retrieval_form.addRow("Embedding model", embedding_path_row)
        semantic_index_row, self.semantic_index_edit = self._path_row(
            retrieval.get("semantic_index"), "Choose semantic index output", directory=False,
            object_name="semanticIndexPathEdit",
            save_dialog=True,
            file_filter="NumPy index (*.npz);;All files (*)",
        )
        retrieval_form.addRow("Semantic index", semantic_index_row)
        self.semantic_device_combo = _DropDown(QComboBox())
        self.semantic_device_combo.addItems(("auto", "cpu", "mps", "cuda"))
        self.semantic_device_combo.setCurrentText(
            str(retrieval.get("semantic_device", "cpu"))
        )
        retrieval_form.addRow("Embedding device", self.semantic_device_combo)
        self.embedding_precision_combo = _DropDown(QComboBox())
        self.embedding_precision_combo.addItems(("auto", "fp32", "fp16", "bf16"))
        self.embedding_precision_combo.setCurrentText(str(retrieval.get("precision", "auto")))
        retrieval_form.addRow("Embedding precision", self.embedding_precision_combo)
        self.embedding_pooling_combo = _DropDown(QComboBox())
        self.embedding_pooling_combo.addItems(("auto", "mean", "cls", "max", "last_token"))
        self.embedding_pooling_combo.setCurrentText(str(retrieval.get("pooling", "auto")))
        retrieval_form.addRow("Embedding pooling", self.embedding_pooling_combo)
        self.embedding_max_sequence = self._integer_field(
            "embeddingMaxSequenceSpin", retrieval.get("max_sequence_tokens", 256), 8, 65536,
        )
        retrieval_form.addRow("Embedding max sequence tokens", self.embedding_max_sequence)
        self.embedding_query_prefix = QLineEdit(str(retrieval.get("query_prefix", "")))
        retrieval_form.addRow("Query prefix", self.embedding_query_prefix)
        self.embedding_document_prefix = QLineEdit(str(retrieval.get("document_prefix", "")))
        retrieval_form.addRow("Document prefix", self.embedding_document_prefix)
        self.embedding_revision = QLineEdit(str(retrieval.get("revision", "")))
        retrieval_form.addRow("Model revision (optional)", self.embedding_revision)
        self.embedding_trust_remote_code = QCheckBox("Allow custom code from embedding model")
        self.embedding_trust_remote_code.setChecked(bool(retrieval.get("trust_remote_code", False)))
        self.embedding_trust_remote_code.setToolTip(
            "Runs Python code supplied by the embedding model repository. Only enable this for "
            "a source you trust; it is disabled by default."
        )
        retrieval_form.addRow("Custom embedding code", self.embedding_trust_remote_code)
        self.chunk_tokens = self._integer_field(
            "chunkTokensSpin", retrieval.get("chunk_tokens", 180), 1, 4096,
        )
        retrieval_form.addRow("Chunk tokens", self.chunk_tokens)
        self.chunk_overlap = self._integer_field(
            "chunkOverlapSpin", retrieval.get("chunk_overlap_tokens", 35), 0, 2048,
        )
        retrieval_form.addRow("Chunk overlap", self.chunk_overlap)
        self.embedding_batch = self._integer_field(
            "embeddingBatchSpin", retrieval.get("embedding_batch_size", 32), 1, 256,
        )
        retrieval_form.addRow("Embedding batch size", self.embedding_batch)
        self.rrf_k = self._integer_field("rrfKSpin", retrieval.get("rrf_k", 60), 1, 1000)
        retrieval_form.addRow("Reciprocal-rank fusion k", self.rrf_k)
        self.max_expansions = self._integer_field(
            "maxExpansionsSpin", retrieval.get("max_expansions", 1), 0, 10,
        )
        retrieval_form.addRow("Maximum query expansions", self.max_expansions)
        candidate_limits = retrieval.get("candidate_limits", {})
        record_limits = retrieval.get("record_limits", {})
        self.candidate_limits: dict[str, QSpinBox] = {}
        self.record_limits: dict[str, QSpinBox] = {}
        default_candidate_limits = {"fast": 15, "standard": 30, "deep": 50}
        default_record_limits = {"fast": 5, "standard": 8, "deep": 12}
        for depth in ("fast", "standard", "deep"):
            candidate_field = self._integer_field(
                f"{depth}CandidateLimitSpin",
                candidate_limits.get(depth, default_candidate_limits[depth]), 0, 1000,
            )
            record_field = self._integer_field(
                f"{depth}RecordLimitSpin",
                record_limits.get(depth, default_record_limits[depth]), 0, 1000,
            )
            self.candidate_limits[depth] = candidate_field
            self.record_limits[depth] = record_field
            retrieval_form.addRow(f"{depth.title()} candidate limit", candidate_field)
            retrieval_form.addRow(f"{depth.title()} record limit", record_field)

        for tab, title in (
            (model_tab, "Model"),
            (generation_tab, "Generation"),
            (retrieval_tab, "Rama context"),
        ):
            scroll = QScrollArea()
            scroll.setWidgetResizable(True)
            scroll.setFrameShape(QFrame.Shape.NoFrame)
            scroll.setWidget(tab)
            tabs.addTab(scroll, title)
        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Save | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout = QVBoxLayout(self)
        layout.addWidget(tabs)
        layout.addWidget(buttons)
        self._update_path_labels()

    def _path_row(
        self, value: str | Path | None, title: str, *, directory: bool, object_name: str,
        file_filter: str = "All files (*)", save_dialog: bool = False,
        preserve_value: bool = False,
    ) -> tuple[QWidget, QLineEdit]:
        container = QWidget()
        row = QHBoxLayout(container)
        row.setContentsMargins(0, 0, 0, 0)
        edit_value = str(value).strip() if preserve_value and value else _display_config_path(
            value, self.project_root,
        )
        edit = QLineEdit(edit_value)
        edit.setObjectName(object_name)
        button = QPushButton("Browse")
        button.clicked.connect(
            lambda: self._browse_path(edit, title, directory, file_filter, save_dialog)
        )
        row.addWidget(edit, 1)
        row.addWidget(button)
        return container, edit

    def _browse_path(
        self, edit: QLineEdit, title: str, directory: bool, file_filter: str, save_dialog: bool,
    ) -> None:
        initial = edit.text().strip() or str(self.project_root)
        if directory:
            selected = QFileDialog.getExistingDirectory(self, title, initial)
        elif save_dialog:
            selected = QFileDialog.getSaveFileName(self, title, initial, file_filter)[0]
        else:
            selected = QFileDialog.getOpenFileName(self, title, initial, file_filter)[0]
        if selected:
            edit.setText(selected)

    @staticmethod
    def _integer_field(name: str, value: int, minimum: int, maximum: int) -> QSpinBox:
        field = QSpinBox()
        field.setObjectName(name)
        field.setRange(minimum, maximum)
        field.setValue(int(value) if value is not None else 0 if minimum == 1 else minimum)
        return _Stepper(field)

    @staticmethod
    def _decimal_field(
        name: str, value: float, minimum: float, maximum: float, decimals: int,
    ) -> QDoubleSpinBox:
        field = QDoubleSpinBox()
        field.setObjectName(name)
        field.setRange(minimum, maximum)
        field.setDecimals(decimals)
        field.setValue(float(value) if value is not None else minimum)
        return _Stepper(field)

    def _update_path_labels(self) -> None:
        backend = self.backend_combo.currentData()
        self.model_path_label.setText({
            "scratch": "Scratch checkpoint",
            "transformers": "Local folder or Hugging Face model ID",
        }.get(backend, "Model reference"))
        self.model_path_edit.setPlaceholderText(
            "organization/model-id or local model folder"
            if backend == "transformers" else ""
        )
        self.adapter_path_edit.setEnabled(backend != "scratch")
        self.precision_combo.setEnabled(backend == "transformers")
        self.trust_remote_code.setEnabled(backend == "transformers")

    def selected_config(self) -> dict:
        config = deepcopy(self.config)
        model = config.setdefault("model", {})
        backend = self.backend_combo.currentData()
        raw_model_path = self.model_path_edit.text().strip()
        model_path = (
            _display_model_reference(raw_model_path, self.project_root)
            if backend == "transformers"
            else _display_config_path(raw_model_path, self.project_root)
        )
        model.update({
            "backend": backend,
            "path": model_path,
            "adapter_path": (
                _display_config_path(self.adapter_path_edit.text().strip(), self.project_root) or None
                if backend != "scratch" else None
            ),
            "precision": self.precision_combo.currentText(),
            "trust_remote_code": (
                self.trust_remote_code.isChecked() if backend == "transformers" else False
            ),
            "revision": self.model_revision.text().strip() or None,
        })
        generation = config.setdefault("generation", {})
        for obsolete_key in ("min_p", "thinking_mode", "qwen3_profiles"):
            generation.pop(obsolete_key, None)
        model.pop("thinking_mode", None)
        generation.update({
            "context_length": self.context_length.value(),
            "max_new_tokens": self.max_new_tokens.value() or None,
            "do_sample": self.do_sample.isChecked(),
            "temperature": self.temperature.value(),
            "top_k": self.top_k.value(),
            "top_p": self.top_p.value(),
            "repetition_penalty": self.repetition_penalty.value(),
            "system_prompt": self.system_prompt.toPlainText().strip() or None,
        })
        paths = config.setdefault("paths", {})
        knowledge_path = _display_config_path(
            self.knowledge_path_edit.text().strip(), self.project_root,
        )
        if knowledge_path:
            paths["knowledge_store"] = knowledge_path
            paths.pop("knowledge_source", None)
        else:
            paths.pop("knowledge_source", None)
            paths.pop("knowledge_store", None)
        feedback_path = _display_config_path(
            self.feedback_path_edit.text().strip(), self.project_root,
        )
        if feedback_path:
            paths["feedback_store"] = feedback_path
        else:
            paths.pop("feedback_store", None)
        retrieval = config.setdefault("retrieval", {})
        retrieval.update({
            "semantic_enabled": self.semantic_enabled.isChecked(),
            "embedding_model": _display_model_reference(
                self.embedding_path_edit.text().strip(), self.project_root,
            ),
            "semantic_index": _display_config_path(
                self.semantic_index_edit.text().strip(), self.project_root,
            ),
            "semantic_device": self.semantic_device_combo.currentText(),
            "precision": self.embedding_precision_combo.currentText(),
            "pooling": self.embedding_pooling_combo.currentText(),
            "max_sequence_tokens": self.embedding_max_sequence.value(),
            "query_prefix": self.embedding_query_prefix.text(),
            "document_prefix": self.embedding_document_prefix.text(),
            "revision": self.embedding_revision.text().strip(),
            "trust_remote_code": self.embedding_trust_remote_code.isChecked(),
            "chunk_tokens": self.chunk_tokens.value(),
            "chunk_overlap_tokens": self.chunk_overlap.value(),
            "embedding_batch_size": self.embedding_batch.value(),
            "rrf_k": self.rrf_k.value(),
            "max_expansions": self.max_expansions.value(),
            "candidate_limits": {
                depth: field.value() for depth, field in self.candidate_limits.items()
            },
            "record_limits": {
                depth: field.value() for depth, field in self.record_limits.items()
            },
        })
        return config


class _Stepper(QWidget):
    """Rounded value box + separate round shell holding up/down arrows."""

    def __init__(self, field, parent: QWidget | None = None):
        super().__init__(parent)
        self.field = field
        field.setButtonSymbols(QAbstractSpinBox.ButtonSymbols.NoButtons)
        field.setFixedHeight(30)
        field.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
        row = QHBoxLayout(self)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(5)
        row.addWidget(field, 1)
        shell = QWidget()
        shell.setObjectName("stepperShell")
        shell.setFixedWidth(30)
        shell.setFixedHeight(30)
        col = QVBoxLayout(shell)
        col.setContentsMargins(1, 2, 1, 2)
        col.setSpacing(0)
        up = QPushButton("\u25b2")
        up.setObjectName("stepperUp")
        down = QPushButton("\u25bc")
        down.setObjectName("stepperDown")
        up.clicked.connect(field.stepUp)
        down.clicked.connect(field.stepDown)
        col.addWidget(up, 1)
        col.addWidget(down, 1)
        row.addWidget(shell)

    def __getattr__(self, name):
        return getattr(self.field, name)


class _WrapDelegate(QStyledItemDelegate):
    """Word-wrap item text and auto-size each row."""

    def sizeHint(self, option, index):  # noqa: N802
        text = str(index.data(Qt.ItemDataRole.DisplayRole) or "")
        width = max(80, option.rect.width() - 20)
        metrics = option.fontMetrics
        rect = metrics.boundingRect(
            QRect(0, 0, width, 10000),
            int(Qt.TextFlag.TextWordWrap),
            text,
        )
        return QSize(width + 20, rect.height() + 14)


class _OptionRow(QWidget):
    """Single selectable row: top-aligned check + wrapped label."""

    def __init__(self, index: int, text: str, selected: bool, popup: "_OptionPopup"):
        super().__init__(popup.list_widget)
        self.index = index
        self._popup = popup
        self.setObjectName("optRow")
        self.setProperty("selected", "true" if selected else "false")
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        row = QHBoxLayout(self)
        row.setContentsMargins(12, 9, 12, 9)
        row.setSpacing(8)
        check = QLabel("\u2713" if selected else "")
        check.setObjectName("optCheck")
        check.setFixedWidth(16)
        check.setAlignment(Qt.AlignmentFlag.AlignTop | Qt.AlignmentFlag.AlignLeft)
        row.addWidget(check, 0, Qt.AlignmentFlag.AlignTop)
        label = QLabel(text)
        label.setObjectName("optText")
        label.setWordWrap(True)
        label.setTextFormat(Qt.TextFormat.PlainText)
        row.addWidget(label, 1)

    def mousePressEvent(self, _event) -> None:  # noqa: N802
        self._popup.choose(self.index)

    def enterEvent(self, _event) -> None:  # noqa: N802
        self._popup.set_hover(self.index)

    def leaveEvent(self, _event) -> None:  # noqa: N802
        self._popup.set_hover(-1)


class _OptionPopup(QWidget):
    """Independent floating popup: scrollable options, click/Escape to close."""

    chosen = Signal(int)

    def __init__(self, items: list[str], current: int, width: int, parent=None):
        super().__init__(parent, Qt.WindowType.Popup | Qt.WindowType.FramelessWindowHint)
        self.setAttribute(Qt.WidgetAttribute.WA_TranslucentBackground, True)
        self.setFocusPolicy(Qt.FocusPolicy.StrongFocus)
        self._items = items
        self._current = current
        self._hover = -1
        self._focus = current if current >= 0 else 0

        box = QFrame()
        box.setObjectName("dropPopup")
        outer = QVBoxLayout(self)
        outer.setContentsMargins(8, 8, 8, 8)
        outer.addWidget(box)
        layout = QVBoxLayout(box)
        layout.setContentsMargins(6, 6, 6, 6)
        layout.setSpacing(0)

        scroll = QScrollArea()
        scroll.setObjectName("dropScroll")
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.Shape.NoFrame)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        scroll.setVerticalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAsNeeded)
        scroll.setMaximumHeight(260)
        self.list_widget = QWidget()
        self.rows_layout = QVBoxLayout(self.list_widget)
        self.rows_layout.setContentsMargins(0, 0, 0, 0)
        self.rows_layout.setSpacing(3)
        scroll.setWidget(self.list_widget)
        layout.addWidget(scroll, 1)

        for index, text in enumerate(items):
            self.rows_layout.addWidget(_OptionRow(index, text, index == current, self))
        self.setFixedWidth(width)

    # -- interaction ---------------------------------------------------------
    def choose(self, index: int) -> None:
        self.chosen.emit(index)
        self.hide()

    def set_hover(self, index: int) -> None:
        if index == self._hover:
            return
        self._hover = index
        self._repolish()

    def _repolish(self) -> None:
        for i in range(self.rows_layout.count()):
            row = self.rows_layout.itemAt(i).widget()
            state = "true" if i == self._current else "false"
            focus = "true" if i == self._focus else "false"
            hover = "true" if i == self._hover else "false"
            row.setProperty("selected", state)
            row.setProperty("focused", focus)
            row.setProperty("hovered", hover)
            row.style().unpolish(row)
            row.style().polish(row)

    def keyPressEvent(self, event) -> None:  # noqa: N802
        count = self.rows_layout.count()
        if event.key() == Qt.Key.Key_Escape:
            self.hide()
        elif event.key() in (Qt.Key.Key_Down, Qt.Key.Key_Up) and count:
            step = 1 if event.key() == Qt.Key.Key_Down else -1
            self._focus = (self._focus + step) % count
            self._repolish()
            row = self.rows_layout.itemAt(self._focus).widget()
            row.ensureVisible if hasattr(row, "ensureVisible") else None
        elif event.key() in (Qt.Key.Key_Return, Qt.Key.Key_Enter) and count:
            self.choose(self._focus)
        else:
            super().keyPressEvent(event)


class _SelectTrigger(QWidget):
    """Value box + right chevron that flips when the popup is open."""

    clicked = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setObjectName("selectTrigger")
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFixedHeight(30)
        row = QHBoxLayout(self)
        row.setContentsMargins(10, 0, 8, 0)
        row.setSpacing(6)
        self.text_label = QLabel("")
        self.text_label.setObjectName("selectText")
        self.text_label.setTextFormat(Qt.TextFormat.PlainText)
        row.addWidget(self.text_label, 1)
        self.chevron = QLabel("\u25be")
        self.chevron.setObjectName("selectChevron")
        row.addWidget(self.chevron, 0)

    def set_value(self, text: str) -> None:
        self.text_label.setText(text)
        self.setToolTip(text)

    def set_open(self, open_: bool) -> None:
        self.chevron.setText("\u25b4" if open_ else "\u25be")
        self.setProperty("open", "true" if open_ else "false")
        self.style().unpolish(self)
        self.style().polish(self)

    def mousePressEvent(self, _event) -> None:  # noqa: N802
        self.clicked.emit()


class _DropDown(QWidget):
    """Custom select: trigger button + independent floating option popup."""

    def __init__(self, combo: QComboBox, parent: QWidget | None = None):
        super().__init__(parent)
        self.field = combo
        combo.setParent(self)
        combo.hide()
        self.trigger = _SelectTrigger(self)
        row = QHBoxLayout(self)
        row.setContentsMargins(0, 0, 0, 0)
        row.addWidget(self.trigger, 1)
        self._popup_win = None
        combo.currentIndexChanged.connect(self._sync_trigger)
        combo.model().rowsInserted.connect(lambda *_a: self._sync_trigger())
        combo.model().rowsRemoved.connect(lambda *_a: self._sync_trigger())
        self._sync_trigger()
        self.trigger.clicked.connect(self._popup)

    def _sync_trigger(self, *_args) -> None:
        text = self.field.currentText() or ("Select\u2026" if self.field.count() == 0 else "")
        self.trigger.set_value(text)

    def _popup(self) -> None:
        if self.field.count() == 0:
            return
        if self._popup_win is not None:
            self._popup_win.hide()
            self._popup_win = None
        width = max(self.trigger.width(), 280)
        screen = QGuiApplication.screenAt(self.mapToGlobal(QPoint(0, 0)))
        if screen is not None:
            width = min(width, screen.availableGeometry().width() - 32)
        popup = _OptionPopup(
            [self.field.itemText(i) for i in range(self.field.count())],
            self.field.currentIndex(), width, self,
        )
        popup.chosen.connect(self._apply_choice)
        popup.destroyed.connect(lambda *_a: self._popup_closed())
        pos = self.mapToGlobal(QPoint(0, self.height() + 6))
        area = (screen.availableGeometry() if screen is not None
                else QGuiApplication.primaryScreen().availableGeometry())
        est_h = min(300, popup.sizeHint().height() or 260)
        if pos.y() + est_h > area.bottom() - 14:
            pos = self.mapToGlobal(QPoint(0, -est_h - 6))
        pos.setX(min(max(pos.x(), area.left() + 14), area.right() - width - 14))
        pos.setY(min(max(pos.y(), area.top() + 14), area.bottom() - est_h - 14))
        popup.move(pos)
        self._popup_win = popup
        self.trigger.set_open(True)
        popup.show()
        popup.raise_()
        popup.setFocus()

    def _popup_closed(self) -> None:
        self._popup_win = None
        try:
            self.trigger.set_open(False)
        except RuntimeError:
            pass

    def _apply_choice(self, index: int) -> None:
        if 0 <= index < self.field.count():
            self.field.setCurrentIndex(index)

    def __getattr__(self, name):
        return getattr(self.field, name)


class _ControlRoomStyle(UIStyle):
    """AppShell style extended with Control Room page surfaces."""

    def qss(self) -> str:
        base = super().qss()
        c = self.theme.colors
        s = self.s
        return base + f"""
        QFrame#modelBar {{ background: {c['card']}; border: 1px solid {c['border']}; border-radius: {s(10)}px; }}
        QFrame#card {{ background: {c['card']}; border: 1px solid {c['border']}; border-radius: {s(10)}px; }}
        QFrame#hero {{ background: {c['sidebar']}; border: 1px solid {c['border']}; border-radius: {s(14)}px; }}
        QFrame#divider {{ background: {c['border']}; }}
        QLabel#pageEyebrow, QLabel#eyebrow {{ color: {c['accent']}; font-size: {15 * self.zoom * 0.6:.1f}pt; font-weight: 700; letter-spacing: 1px; }}
        QLabel#pageTitle {{ color: {c['text']}; font-size: {s(24)}px; font-weight: 700; }}
        QLabel#sectionTitle {{ color: {c['text']}; font-size: {s(16)}px; font-weight: 700; }}
        QLabel#cardTitle {{ color: {c['text']}; font-size: {s(12)}px; font-weight: 700; }}
        QLabel#metric {{ color: {c['text']}; font-size: {s(19)}px; font-weight: 700; }}
        QLabel#accent {{ color: {c['accent']}; font-weight: 700; }}
        QLabel#muted, QLabel#mutedLabel {{ color: {c['muted']}; }}
        QLabel#heroTitle {{ color: {c['text']}; font-size: {s(20)}px; font-weight: 600; }}
        QLabel#heroSub {{ color: {c['muted']}; font-size: {s(12)}px; }}
        QLabel#statusChip {{ color: {c['accent']}; font-size: {s(11)}px; font-weight: 600; letter-spacing: 0.4px; }}
        QLabel#drawerStatus {{ color: {c['muted']}; font-size: {s(11)}px; padding: {s(8)}px {s(4)}px 0 {s(4)}px; }}
        QLabel#pageStatus {{ color: {c['muted']}; font-size: {s(11)}px; font-weight: 600; letter-spacing: 0.5px; }}
        QPushButton#primaryButton {{ background: {c['accent']}; color: {c['accent_text']}; border-color: {c['accent']}; }}
        QPushButton#navItem {{ text-align: left; }}
        QPushButton#navItem:checked {{ background: {c['accent']}; color: {c['accent_text']}; border-color: {c['accent']}; }}
        QTableWidget {{ background: {c['input']}; color: {c['text']}; border: 1px solid {c['border']}; border-radius: {s(6)}px; gridline-color: {c['border']}; alternate-background-color: {c['card']}; }}
        QHeaderView::section {{ background: {c['card']}; color: {c['muted']}; border: 0; border-bottom: 1px solid {c['border']}; padding: 7px; font-weight: 700; }}
        QProgressBar {{ background: {c['input']}; color: {c['text']}; border: 0; border-radius: 4px; height: 8px; }}
        QProgressBar::chunk {{ background: {c['accent']}; border-radius: 4px; }}
        QStatusBar {{ background: transparent; color: {c['muted']}; border: 0; }}
        QStatusBar::item {{ border: 0; }}
        QPlainTextEdit, QTextEdit {{ background: {c['input']}; color: {c['text']}; border: 1px solid {c['border']}; border-radius: {s(6)}px; padding: {s(6)}px; selection-background-color: {c['accent']}; selection-color: {c['accent_text']}; }}
        QLineEdit, QComboBox {{ background: {c['input']}; color: {c['text']}; border: 1px solid {c['border']}; border-radius: {s(12)}px; padding: 0 {s(10)}px; selection-background-color: {c['accent']}; selection-color: {c['accent_text']}; }}
        QComboBox::down-arrow {{ image: none; width: 0; }}
        QComboBox QAbstractItemView {{ background: {c['card']}; color: {c['text']}; border: 1px solid {c['border']}; border-radius: {s(8)}px; padding: {s(4)}px; selection-background-color: {c['accent']}; selection-color: {c['accent_text']}; }}
        QComboBox QAbstractItemView::item {{ min-height: {s(30)}px; padding: {s(5)}px {s(12)}px; }}
        QWidget#selectTrigger {{ background: {c['input']}; border: 1px solid {c['border']}; border-radius: {s(12)}px; }}
        QWidget#selectTrigger[open="true"] {{ border-color: {c['accent']}; }}
        QWidget#selectTrigger:hover {{ border-color: {c['accent']}; }}
        QLabel#selectText {{ color: {c['text']}; }}
        QLabel#selectChevron {{ color: {c['muted']}; font-size: {s(11)}px; }}
        QFrame#dropPopup {{ background: {c['window']}; border: 1px solid {c['border']}; border-radius: {s(12)}px; }}
        QScrollArea#dropScroll {{ background: transparent; border: 0; }}
        QWidget#optRow {{ background: transparent; border-radius: {s(6)}px; }}
        QWidget#optRow[hovered="true"] {{ background: {c['hover']}; }}
        QWidget#optRow[focused="true"] {{ background: {c['hover']}; }}
        QWidget#optRow[selected="true"] QLabel#optText {{ font-weight: 600; }}
        QLabel#optCheck {{ color: {c['accent']}; font-size: {s(12)}px; }}
        QLabel#optText {{ color: {c['text']}; }}
        QWidget#optRow[selected="true"] QLabel#optText {{ color: {c['text']}; }}
        QAbstractSpinBox {{ background: {c['input']}; color: {c['text']}; border: 1px solid {c['border']}; border-radius: {s(12)}px; padding: 0 {s(8)}px; selection-background-color: {c['accent']}; selection-color: {c['accent_text']}; }}
        QAbstractSpinBox::up-button, QAbstractSpinBox::down-button {{ border: 0; width: 0; }}
        QWidget#stepperShell {{ background: {c['card']}; border: 1px solid {c['border']}; border-radius: {s(10)}px; }}
        QPushButton#stepperUp, QPushButton#stepperDown {{ border: 0; background: transparent; color: {c['muted']}; font-size: {s(10)}px; padding: 0; }}
        QPushButton#stepperUp:hover, QPushButton#stepperDown:hover {{ color: {c['text']}; background: {c['hover']}; border-radius: {s(7)}px; }}
        QAbstractItemView {{ background: {c['card']}; color: {c['text']}; border: 1px solid {c['border']}; selection-background-color: {c['accent']}; selection-color: {c['accent_text']}; outline: 0; }}
        QComboBox QAbstractItemView {{ background: {c['card']}; }}
        QTabWidget::pane {{ border: 1px solid {c['border']}; border-radius: {s(6)}px; top: -1px; }}
        QTabBar::tab {{ background: {c['card']}; color: {c['muted']}; padding: {s(7)}px {s(14)}px; border: 1px solid {c['border']}; border-bottom: 0; border-top-left-radius: {s(6)}px; border-top-right-radius: {s(6)}px; }}
        QTabBar::tab:selected {{ background: {c['input']}; color: {c['text']}; }}
        QTabBar::tab:hover {{ color: {c['text']}; }}
        QToolTip {{ background: {c['card']}; color: {c['text']}; border: 1px solid {c['border']}; }}
        QMenu {{ background: {c['card']}; color: {c['text']}; border: 1px solid {c['border']}; }}
        QMenu::item:selected {{ background: {c['accent']}; color: {c['accent_text']}; }}
        QDialog {{ background: {c['window']}; }}
        QMessageBox {{ background: {c['window']}; }}
        QScrollArea, QScrollArea > QWidget > QWidget {{ background: transparent; border: 0; }}
        QScrollArea#pageScroll, QScrollArea#pageScroll > QWidget, QWidget#pageSurface {{ background: {c['window']}; border: 0; }}
        QStackedWidget > QWidget {{ background: {c['window']}; }}
        """


