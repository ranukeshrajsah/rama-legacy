"""Rama Backend Monitor — PySide6 console for the Rama Platform 2.0 server.

Monitors and controls the FastAPI backend (:8798 by default):
model/queue state, connected sessions and API keys, live requests,
activity feed, and kick/revoke/cancel actions.

Run:  PYTHONPATH=rama-shell/src python3 rama_backend_monitor.py
Login requires an admin account (admin session only — no admin key needed).
"""
from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from PySide6.QtCore import QTimer, Qt
from PySide6.QtGui import QColor
from PySide6.QtWidgets import (
    QCheckBox, QDialog, QFrame, QGraphicsDropShadowEffect, QHBoxLayout,
    QHeaderView, QLabel, QLineEdit, QMainWindow, QMessageBox, QPushButton,
    QTabWidget, QTableWidget, QTableWidgetItem, QTextEdit, QVBoxLayout,
    QWidget,
)

ROOT = Path(__file__).resolve().parent.parent.parent
_SHELL = ROOT / "rama-shell" / "src"
if _SHELL.is_dir() and str(_SHELL) not in sys.path:
    sys.path.insert(0, str(_SHELL))

from rama_shell2 import AppShell, run  # noqa: E402

DEFAULT_URL = "http://127.0.0.1:8798"


class Api:
    """Tiny HTTP client: session cookie + CSRF + admin key headers."""

    def __init__(self, base: str):
        self.base = base.rstrip("/")
        self.cookie = ""
        self.csrf = ""

    def _req(self, method: str, path: str, body: dict | None = None) -> dict | list:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if self.cookie:
            req.add_header("Cookie", self.cookie)
        if self.csrf and method not in {"GET", "HEAD"}:
            req.add_header("X-CSRF-Token", self.csrf)
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                raw = r.read()
                for h in r.headers.get_all("Set-Cookie") or []:
                    if h.startswith("rama_session="):
                        self.cookie = h.split(";", 1)[0]
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as e:
            try:
                detail = json.loads(e.read()).get("detail", e.reason)
            except Exception:
                detail = e.reason
            raise RuntimeError(f"{e.code}: {detail}") from None
        except urllib.error.URLError as e:
            raise RuntimeError(f"unreachable: {e.reason}") from None

    def get(self, path): return self._req("GET", path)
    def post(self, path, body=None): return self._req("POST", path, body or {})
    def delete(self, path): return self._req("DELETE", path)


_SESSION_FILE = ROOT / "runtime" / "monitor_session.json"
_SESSION_TTL = 24 * 3600


def _load_session() -> dict | None:
    try:
        d = json.loads(_SESSION_FILE.read_text())
        if time.time() - float(d.get("saved_at", 0)) < _SESSION_TTL:
            return d
    except Exception:
        pass
    return None


def _save_session(data: dict) -> None:
    try:
        _SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
        _SESSION_FILE.write_text(json.dumps({**data, "saved_at": time.time()}))
        _SESSION_FILE.chmod(0o600)
    except Exception:
        pass


def _clear_session() -> None:
    try:
        _SESSION_FILE.unlink(missing_ok=True)
    except Exception:
        pass


def _probe_http(url: str, timeout: float = 1.5) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return 200 <= r.status < 400
    except Exception:
        return False


# ---------------------------------------------------------------------------
# Old runtime daemon (rama_slm.runtime_daemon) — JSON-lines over unix socket
# ---------------------------------------------------------------------------

DAEMON_SOCK = ROOT / "runtime" / "rama-runtime.sock"


def daemon_call(cmd: dict, timeout: float = 10.0) -> dict:
    import socket
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(timeout)
    try:
        s.connect(str(DAEMON_SOCK))
        s.sendall((json.dumps(cmd, ensure_ascii=False) + "\n").encode())
        buf = b""
        while b"\n" not in buf and len(buf) < 4 * 1024 * 1024:
            chunk = s.recv(65536)
            if not chunk:
                break
            buf += chunk
        return json.loads(buf.split(b"\n", 1)[0].decode() or "{}")
    finally:
        s.close()


def daemon_up() -> bool:
    try:
        return DAEMON_SOCK.exists() and bool(daemon_call({"cmd": "ping"}, 2).get("ok", True))
    except Exception:
        return False


class DaemonTab(QWidget):
    """Controls the shared runtime daemon: start/stop, model load/unload, test."""

    def __init__(self, monitor: "Monitor"):
        super().__init__()
        self.m = monitor
        v = QVBoxLayout(self)

        self.status_lbl = QLabel("checking…")
        self.status_lbl.setStyleSheet("font-size:12px; padding:6px;")
        v.addWidget(self.status_lbl)

        row = QHBoxLayout()
        self.start_btn = QPushButton("Start daemon")
        self.stop_btn = QPushButton("Stop daemon")
        self.load_btn = QPushButton("Load model")
        self.unload_btn = QPushButton("Unload model")
        for b in (self.start_btn, self.stop_btn, self.load_btn, self.unload_btn):
            row.addWidget(b)
        row.addStretch(1)
        v.addLayout(row)
        self.start_btn.clicked.connect(self._start)
        self.stop_btn.clicked.connect(self._stop)
        self.load_btn.clicked.connect(self._load)
        self.unload_btn.clicked.connect(lambda: self._cmd({"cmd": "unload"}, "unloaded"))

        cfg = QHBoxLayout()
        cfg.addWidget(QLabel("config:"))
        self.cfg_path = QLineEdit(str(ROOT / "config.json"))
        cfg.addWidget(self.cfg_path, 1)
        v.addLayout(cfg)

        trow = QHBoxLayout()
        trow.addWidget(QLabel("test prompt:"))
        self.test_prompt = QLineEdit("Say OK")
        trow.addWidget(self.test_prompt, 1)
        self.gen_btn = QPushButton("Generate")
        self.gen_btn.clicked.connect(self._generate)
        trow.addWidget(self.gen_btn)
        v.addLayout(trow)

        self.out = QTextEdit(); self.out.setReadOnly(True)
        self.out.setStyleSheet("font-family: Menlo, monospace; font-size: 11px;")
        v.addWidget(self.out, 1)

    # -- actions ---------------------------------------------------------------
    def _start(self):
        if daemon_up():
            return
        import subprocess
        log = open(ROOT / "runtime" / "daemon_monitor.log", "ab", buffering=0)
        subprocess.Popen([sys.executable, "-m", "rama_slm.runtime_daemon"],
                         cwd=str(ROOT), stdout=log, stderr=subprocess.STDOUT,
                         start_new_session=True)
        QTimer.singleShot(1500, self.refresh)

    def _stop(self):
        try:
            daemon_call({"cmd": "shutdown"}, 10)
        except Exception:
            pass
        QTimer.singleShot(800, self.refresh)

    def _load(self):
        path = self.cfg_path.text().strip()
        if path:
            self._cmd({"cmd": "load", "config": path}, "model loaded")

    def _cmd(self, cmd: dict, ok_msg: str):
        try:
            r = daemon_call(cmd, 300 if cmd.get("cmd") == "load" else 30)
            self.out.append(f"[{time.strftime('%H:%M:%S')}] {cmd['cmd']} → "
                            f"{r.get('status') or r}")
            if r.get("status") == "error":
                QMessageBox.warning(self, "Daemon", str(r.get("error") or r))
        except Exception as exc:
            QMessageBox.warning(self, "Daemon", str(exc))
        self.refresh()

    def _generate(self):
        prompt = self.test_prompt.text().strip() or "Say OK"
        self.gen_btn.setEnabled(False)
        try:
            r = daemon_call({"cmd": "generate",
                             "messages": [{"role": "user", "content": prompt}],
                             "max_tokens": 60}, 120)
            self.out.append(f"[{time.strftime('%H:%M:%S')}] generate → "
                            f"{str(r.get('text') or r)[:500]}")
        except Exception as exc:
            QMessageBox.warning(self, "Generate", str(exc))
        finally:
            self.gen_btn.setEnabled(True)
            self.refresh()

    def refresh(self):
        try:
            if not daemon_up():
                self.status_lbl.setText("● daemon: OFFLINE")
                self.status_lbl.setStyleSheet("color:#f87171; font-size:12px; padding:6px;")
                self.start_btn.setEnabled(True); self.stop_btn.setEnabled(False)
                self.load_btn.setEnabled(False); self.unload_btn.setEnabled(False)
                return
            st = daemon_call({"cmd": "status"}, 5)
            model = st.get("config_path") or "—"
            slots = st.get("slots") or []
            slot_txt = ", ".join(f"{s.get('name','?')}={s.get('state','?')}" for s in slots) or "—"
            self.status_lbl.setText(
                f"● daemon: {st.get('status','?').upper()}   model: {model}   "
                f"slots: {slot_txt}   busy: {st.get('busy')}")
            self.status_lbl.setStyleSheet("color:#4ade80; font-size:12px; padding:6px;")
            ready = st.get("status") == "ready"
            self.start_btn.setEnabled(False); self.stop_btn.setEnabled(True)
            self.load_btn.setEnabled(not ready); self.unload_btn.setEnabled(ready)
        except Exception as exc:
            self.status_lbl.setText(f"● daemon: error — {exc}")
            self.status_lbl.setStyleSheet("color:#f59e0b; font-size:12px; padding:6px;")


_LOGIN_QSS = """
#bmDialog { background: #14161c; border: 1px solid #2a2f3a; border-radius: 14px; }
#bmCard { background: #1b1e27; border: 1px solid #2a2f3a; border-radius: 12px; }
#bmBrand { color: #7cc4ff; font-size: 22px; font-weight: 800; letter-spacing: 1px; }
#bmTitle { color: #e8eaf0; font-size: 13px; font-weight: 600; }
#bmSub { color: #8b93a5; font-size: 10px; }
#bmField { background: #12141a; border: 1px solid #2a2f3a; border-radius: 8px;
           padding: 8px 10px; color: #e8eaf0; font-size: 12px; }
#bmField:focus { border-color: #4f8fd0; }
#bmLabel { color: #8b93a5; font-size: 10px; font-weight: 600; letter-spacing: 0.5px; }
#bmDot { font-size: 13px; }
#bmDotOk { color: #4ade80; }
#bmDotBad { color: #f87171; }
#bmDotIdle { color: #8b93a5; }
#bmError { color: #f87171; font-size: 10px; }
#bmConnect { background: #4f8fd0; color: #fff; border: none; border-radius: 8px;
             padding: 9px 0; font-size: 12px; font-weight: 700; }
#bmConnect:hover { background: #5f9de0; }
#bmConnect:disabled { background: #2a2f3a; color: #8b93a5; }
#bmCancel { background: transparent; color: #8b93a5; border: 1px solid #2a2f3a;
            border-radius: 8px; padding: 9px 16px; font-size: 12px; }
#bmCancel:hover { color: #e8eaf0; border-color: #3a4152; }
"""


class LoginDialog(QDialog):
    """Branded connect card: server probe, credentials, inline errors."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setObjectName("bmDialog")
        self.setWindowTitle("Rama Backend Monitor")
        self.setModal(True)
        self.setFixedSize(400, 460)
        self.setStyleSheet(_LOGIN_QSS)

        shadow = QGraphicsDropShadowEffect(self)
        shadow.setBlurRadius(30); shadow.setOffset(0, 8)
        shadow.setColor(QColor(0, 0, 0, 160))
        self.setGraphicsEffect(shadow)

        outer = QVBoxLayout(self)
        outer.setContentsMargins(28, 26, 28, 24)
        outer.setSpacing(0)

        # brand
        brand = QLabel("RAMA"); brand.setObjectName("bmBrand")
        brand.setAlignment(Qt.AlignmentFlag.AlignCenter)
        title = QLabel("Backend Monitor")
        title.setObjectName("bmTitle"); title.setAlignment(Qt.AlignmentFlag.AlignCenter)
        sub = QLabel("connect to the platform server")
        sub.setObjectName("bmSub"); sub.setAlignment(Qt.AlignmentFlag.AlignCenter)
        outer.addWidget(brand); outer.addWidget(title); outer.addWidget(sub)
        outer.addSpacing(18)

        # card
        card = QFrame(); card.setObjectName("bmCard")
        cv = QVBoxLayout(card)
        cv.setContentsMargins(18, 16, 18, 16); cv.setSpacing(10)

        def field(label_text: str) -> tuple[QLabel, QLineEdit]:
            lab = QLabel(label_text); lab.setObjectName("bmLabel")
            edit = QLineEdit(); edit.setObjectName("bmField")
            edit.setStyleSheet(_LOGIN_QSS)  # child widgets need it too
            return lab, edit

        # server + live probe
        srow = QHBoxLayout(); srow.setSpacing(8)
        slab, self.url = field("SERVER")
        self.url.setText(DEFAULT_URL)
        self.dot = QLabel("●"); self.dot.setObjectName("bmDot bmDotIdle")
        srow.addWidget(slab); srow.addWidget(self.url, 1); srow.addWidget(self.dot)
        cv.addLayout(srow)

        ulab, self.user = field("USERNAME")
        cv.addWidget(ulab); cv.addWidget(self.user)

        plab, self.pw = field("PASSWORD")
        self.pw.setEchoMode(QLineEdit.EchoMode.Password)
        cv.addWidget(plab)
        prow = QHBoxLayout(); prow.setSpacing(6)
        prow.addWidget(self.pw, 1)
        self.show_pw = QCheckBox("Show")
        self.show_pw.setStyleSheet("color:#8b93a5; font-size:10px;")
        self.show_pw.toggled.connect(
            lambda on: self.pw.setEchoMode(
                QLineEdit.EchoMode.Normal if on else QLineEdit.EchoMode.Password))
        prow.addWidget(self.show_pw)
        cv.addLayout(prow)

        self.error = QLabel(""); self.error.setObjectName("bmError")
        self.error.setWordWrap(True); self.error.hide()
        cv.addWidget(self.error)
        cv.addStretch(1)
        outer.addWidget(card)
        outer.addSpacing(10)

        # remember-me row
        self.remember = QCheckBox("Remember me for 24 hours")
        self.remember.setStyleSheet("color:#8b93a5; font-size:10px;")
        self.remember.setChecked(True)
        outer.addWidget(self.remember)
        outer.addSpacing(10)

        # actions
        self.connect_btn = QPushButton("Connect")
        self.connect_btn.setObjectName("bmConnect")
        self.connect_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.connect_btn.clicked.connect(self._try_connect)
        outer.addWidget(self.connect_btn)
        outer.addSpacing(8)
        cancel = QPushButton("Cancel")
        cancel.setObjectName("bmCancel")
        cancel.setCursor(Qt.CursorShape.PointingHandCursor)
        cancel.clicked.connect(self.reject)
        outer.addWidget(cancel)

        # live server probe (debounced, synchronous — fast enough at 1.5s timeout)
        self._probe_timer = QTimer(self)
        self._probe_timer.setSingleShot(True)
        self._probe_timer.setInterval(500)
        self._probe_timer.timeout.connect(self._probe)
        self.url.textChanged.connect(lambda _t: self._probe_timer.start())
        self.user.returnPressed.connect(self._try_connect)
        self.pw.returnPressed.connect(self._try_connect)

        # restore saved session (<24h) and auto-connect
        saved = _load_session()
        if saved:
            self.url.setText(saved.get("url") or DEFAULT_URL)
            self.user.setText(saved.get("username") or "")
            self.pw.setText(saved.get("password") or "")
            self._auto = True
            QTimer.singleShot(400, self._try_connect)
        else:
            self._auto = False
            QTimer.singleShot(300, self._probe)

    def _probe(self) -> None:
        url = self.url.text().strip().rstrip("/")
        if not url:
            self._set_dot("bmDotIdle", "○")
            return
        ok = _probe_http(f"{url}/api/health", timeout=1.5)
        self._set_dot("bmDotOk" if ok else "bmDotBad", "●" if ok else "○")

    def _set_dot(self, obj: str, glyph: str) -> None:
        self.dot.setText(glyph)
        self.dot.style().unpolish(self.dot); self.dot.style().polish(self.dot)

    def _try_connect(self) -> None:
        self.error.hide()
        self.connect_btn.setEnabled(False)
        self.connect_btn.setText("Connecting…")
        try:
            api = Api(self.url.text().strip() or DEFAULT_URL)
            r = api.post("/api/auth/login",
                         {"username": self.user.text().strip(),
                          "password": self.pw.text()})
            api.csrf = r.get("csrf_token", "")
            me = api.get("/api/auth/me")
            user = (me.get("user") or {}) if isinstance(me, dict) else {}
            if not user.get("is_admin"):
                raise RuntimeError("This account is not an administrator.")
            api.get("/api/admin/monitor/overview")
        except Exception as exc:
            self._fail(str(exc))
            if getattr(self, "_auto", False):
                _clear_session()  # stale saved login — don't loop
            return
        if self.remember.isChecked():
            _save_session({"url": self.url.text().strip() or DEFAULT_URL,
                           "username": self.user.text().strip(),
                           "password": self.pw.text()})
        else:
            _clear_session()
        self.result_api = api
        self.accept()


def _ago(ts) -> str:
    try:
        d = time.time() - float(ts)
    except Exception:
        return "—"
    if d < 60: return f"{int(d)}s ago"
    if d < 3600: return f"{int(d/60)}m ago"
    if d < 86400: return f"{int(d/3600)}h ago"
    return f"{int(d/86400)}d ago"


def _tbl(rows: list[list], headers: list[str]) -> QTableWidget:
    t = QTableWidget(len(rows), len(headers))
    t.setHorizontalHeaderLabels(headers)
    t.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Stretch)
    t.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
    t.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
    t.verticalHeader().setVisible(False)
    for r, row in enumerate(rows):
        for c, val in enumerate(row):
            t.setItem(r, c, QTableWidgetItem("" if val is None else str(val)))
    return t


class Monitor(AppShell):
    app_name = "Rama Backend Monitor"
    org = "Rama"
    defaults = {"theme": "midnight"}

    # -- login ---------------------------------------------------------------
    def on_ready(self) -> None:
        dlg = LoginDialog(self.window())
        if dlg.exec() != QDialog.DialogCode.Accepted or not getattr(dlg, "result_api", None):
            QTimer.singleShot(0, self.window().close)
            return
        self.api = dlg.result_api
        self._build_tabs()
        self._timer = QTimer(self)
        self._timer.setInterval(3000)
        self._timer.timeout.connect(self.refresh_all)
        self._timer.start()
        self.refresh_all()

    # -- UI -------------------------------------------------------------------
    def _build_tabs(self) -> None:
        central = QWidget(); v = QVBoxLayout(central)
        self.tabs = QTabWidget()
        v.addWidget(self.tabs)

        # Overview
        ov = QWidget(); vo = QVBoxLayout(ov)
        self.ov_stats = QLabel("connecting…"); self.ov_stats.setTextInteractionFlags(
            Qt.TextInteractionFlag.TextSelectableByMouse)
        self.ov_model = QLabel(""); self.ov_model.setTextInteractionFlags(
            Qt.TextInteractionFlag.TextSelectableByMouse)
        vo.addWidget(self.ov_stats); vo.addWidget(self.ov_model); vo.addStretch(1)
        self.tabs.addTab(ov, "Overview")

        # Sessions
        sp = QWidget(); vs = QVBoxLayout(sp)
        srow = QHBoxLayout()
        self.sess_tbl = QTableWidget(0, 5)
        self.sess_tbl.setHorizontalHeaderLabels(
            ["User", "Session", "Created", "Last seen", "Expires"])
        self.sess_tbl.horizontalHeader().setSectionResizeMode(
            QHeaderView.ResizeMode.Stretch)
        self.sess_tbl.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.sess_tbl.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        vs.addWidget(self.sess_tbl)
        kick = QPushButton("Kick selected (revoke sessions + keys)")
        kick.clicked.connect(self._kick_selected)
        srow.addWidget(kick); vs.addLayout(srow)
        self.tabs.addTab(sp, "Sessions")

        # API keys
        kp = QWidget(); vk = QVBoxLayout(kp)
        self.key_tbl = QTableWidget(0, 6)
        self.key_tbl.setHorizontalHeaderLabels(
            ["User", "Name", "Prefix", "Scopes", "Created", "Last used"])
        self.key_tbl.horizontalHeader().setSectionResizeMode(
            QHeaderView.ResizeMode.Stretch)
        self.key_tbl.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.key_tbl.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        vk.addWidget(self.key_tbl)
        rk = QPushButton("Revoke selected key")
        rk.clicked.connect(self._revoke_selected)
        vk.addWidget(rk)
        self.tabs.addTab(kp, "API keys")

        # Requests
        rp = QWidget(); vr = QVBoxLayout(rp)
        ar = QHBoxLayout()
        self.act_lbl = QLabel("")
        cancel = QPushButton("Cancel selected generation")
        cancel.clicked.connect(self._cancel_selected)
        ar.addWidget(self.act_lbl); ar.addStretch(1); ar.addWidget(cancel)
        vr.addLayout(ar)
        self.req_tbl = QTableWidget(0, 8)
        self.req_tbl.setHorizontalHeaderLabels(
            ["Time", "User", "Kind", "Model", "Latency", "Gen ms", "Records", "Error"])
        self.req_tbl.horizontalHeader().setSectionResizeMode(
            QHeaderView.ResizeMode.Stretch)
        self.req_tbl.setEditTriggers(QTableWidget.EditTrigger.NoEditTriggers)
        self.req_tbl.setSelectionBehavior(QTableWidget.SelectionBehavior.SelectRows)
        vr.addWidget(self.req_tbl)
        self.tabs.addTab(rp, "Requests")

        # Daemon (old runtime daemon control)
        self.daemon_tab = DaemonTab(self)
        self.tabs.addTab(self.daemon_tab, "Daemon")

        # Activity
        ap = QWidget(); va = QVBoxLayout(ap)
        self.act_view = QTextEdit(); self.act_view.setReadOnly(True)
        self.act_view.setStyleSheet("font-family: Menlo, monospace; font-size: 11px;")
        va.addWidget(self.act_view)
        self.tabs.addTab(ap, "Activity")

        self.setCentralWidget(central)
        self.resize(1100, 700)

    # -- refresh ---------------------------------------------------------------
    def refresh_all(self) -> None:
        try:
            self.daemon_tab.refresh()
        except Exception:
            pass
        try:
            snap = self.api.get("/api/admin/monitor/snapshot?limit=60")
        except Exception as exc:
            self.ov_stats.setText(f"snapshot error: {exc}")
            return
        self._render_snapshot(snap)

    def _render_snapshot(self, snap: dict) -> None:
        ov = snap.get("overview") or {}
        m = ov.get("model") or {}
        q = m.get("queue") or {}
        c = ov.get("counts") or {}
        k = c.get("knowledge") or {}
        self.ov_stats.setText(
            f"Uptime: {int(ov.get('uptime_s', 0))}s   |   "
            f"Users: {c.get('users', '—')}   |   "
            f"Active API keys: {c.get('active_api_keys', '—')}   |   "
            f"Active generations: {ov.get('active_generations', 0)}   |   "
            f"Queue: {q.get('active', 0)} running / {q.get('waiting', 0)} waiting "
            f"(concurrency {q.get('concurrency', '—')})")
        met = ov.get("metrics") or {}
        self.ov_model.setText(
            f"Model: {m.get('backend', '—')} / {m.get('model') or '—'}   loaded={m.get('loaded')}   "
            f"embeddings={m.get('embeddings')}   error={m.get('last_error') or '—'}\n"
            f"24h requests: {met.get('n', 0)}   avg latency: "
            f"{met.get('avg_latency') and round(met['avg_latency'])}ms   "
            f"p95: {met.get('p95_latency') and round(met['p95_latency'])}ms   "
            f"errors: {met.get('errors', 0)}   grounded: {met.get('grounded_rate')}\n"
            f"Knowledge: {k.get('collections', '—')} collections, "
            f"{k.get('documents', '—')} documents, {k.get('chunks', '—')} chunks")

        act = snap.get("active") or []
        self.act_lbl.setText("In-flight: " + (", ".join(
            f"{a['request_id'][:8]}… ({a.get('user_id') or 'anon'})" for a in act) or "none"))
        self._active_ids = [a["request_id"] for a in act]

        sess = snap.get("sessions") or []
        self.sess_tbl.setRowCount(len(sess))
        for r, s in enumerate(sess):
            for ccol, val in enumerate([
                    s.get("username") or s.get("user_id"),
                    (s.get("session_id") or "")[:12],
                    _ago(s.get("created_at")), _ago(s.get("expires_at"))]):
                self.sess_tbl.setItem(r, ccol, QTableWidgetItem(str(val)))

        keys = snap.get("keys") or []
        self._key_rows = {k.get("prefix"): k for k in keys}
        self.key_tbl.setRowCount(len(keys))
        for r, k in enumerate(keys):
            for ccol, val in enumerate([
                    k.get("username") or k.get("user_id"), k.get("name"),
                    k.get("prefix"), ",".join(k.get("scopes") or []),
                    _ago(k.get("created_at")), _ago(k.get("last_used_at"))]):
                self.key_tbl.setItem(r, ccol, QTableWidgetItem(str(val)))

        reqs = snap.get("requests") or []
        self.req_tbl.setRowCount(len(reqs))
        for r, q in enumerate(reqs):
            ts = time.strftime("%H:%M:%S", time.localtime(q.get("ts") or 0))
            for ccol, val in enumerate([
                    ts, q.get("user_id"), q.get("kind"), q.get("model"),
                    q.get("latency_ms") and f"{q['latency_ms']:.0f}ms",
                    q.get("generation_ms") and f"{q['generation_ms']:.0f}ms",
                    q.get("records_used"), (q.get("error") or "")[:60]]):
                self.req_tbl.setItem(r, ccol, QTableWidgetItem(str(val or "")))

        logs = snap.get("logs") or []
        lines = []
        for l in logs:
            lines.append(
                f"{time.strftime('%H:%M:%S', time.localtime(l.get('ts') or 0))} "
                f"[{l.get('status') or 'event'}] [{l.get('category')}] "
                f"{l.get('action') or l.get('path')} · {l.get('username') or l.get('via') or 'anon'}"
                + (f" — {l['detail']}" if l.get("detail") else ""))
        self.act_view.setPlainText("\n".join(reversed(lines)))

    # -- actions ----------------------------------------------------------------
    def _kick_selected(self) -> None:
        row = self.sess_tbl.currentRow()
        if row < 0: return
        uid = self.sess_tbl.item(row, 0).text()
        # username shown; need user_id — sessions table stores it; fetch again
        try:
            sess = self.api.get("/api/admin/monitor/sessions").get("sessions", [])
            match = [s for s in sess
                     if (s.get("username") or s.get("user_id")) == uid]
            if not match:
                QMessageBox.warning(self.window(), "Kick", "Session not found.")
                return
            r = self.api.post("/api/admin/monitor/kick", {"user_id": match[0]["user_id"]})
            QMessageBox.information(self.window(), "Kicked",
                                    f"Removed {r.get('sessions_removed')} sessions, "
                                    f"revoked {r.get('keys_revoked')} API keys.")
            self.refresh_all()
        except Exception as exc:
            QMessageBox.warning(self.window(), "Kick failed", str(exc))

    def _revoke_selected(self) -> None:
        row = self.key_tbl.currentRow()
        if row < 0: return
        prefix = self.key_tbl.item(row, 2).text()
        try:
            k = getattr(self, "_key_rows", {}).get(prefix)
            if not k:
                return
            # revoke via owner's endpoint isn't available cross-user; use admin path
            self.api._req("DELETE", f"/api/admin/monitor/keys/{k['key_id']}") \
                if False else self.api.post("/api/admin/monitor/revoke-key",
                                            {"user_id": k["user_id"], "key_id": k["key_id"]})
            self.refresh_all()
        except Exception as exc:
            QMessageBox.warning(self.window(), "Revoke failed", str(exc))

    def _cancel_selected(self) -> None:
        rid = getattr(self, "_active_ids", [None])[0] if getattr(self, "_active_ids", None) else None
        if not rid:
            QMessageBox.information(self.window(), "Cancel", "No active generation.")
            return
        try:
            self.api.post(f"/api/admin/monitor/requests/{rid}/cancel")
            self.refresh_all()
        except Exception as exc:
            QMessageBox.warning(self.window(), "Cancel failed", str(exc))


def main() -> int:
    return run(Monitor)


if __name__ == "__main__":
    raise SystemExit(main())
