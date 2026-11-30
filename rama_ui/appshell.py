"""AppShell: reusable PySide6 desktop shell (themes, fonts, drawer, settings).

Provides: themes, UI fonts + font picker, collapsible/resizable drawer,
header + page stack, and an extensible settings panel. Nothing else.

Quick start
-----------
    from rama_ui.appshell import AppShell, run
    from PySide6.QtWidgets import QLabel

    class MyApp(AppShell):
        def build_main_page(self):
            return QLabel("Hello")

        def build_drawer_body(self):          # optional
            return QLabel("Navigation goes here")

        def build_settings_sections(self, settings):   # optional
            self.prefs.register("my_flag", False)
            def build(layout):
                box = QCheckBox("Enable the thing")
                settings.bind(box, "my_flag")
                layout.addWidget(box)
            settings.add_section("My App", "App specific options.", build)

    if __name__ == "__main__":
        raise SystemExit(run(MyApp, app_name="My App"))

Notes
-----
* Hooks are called at the end of AppShell.__init__, so a subclass must create
  any state it needs inside the hooks (or before calling super().__init__).
* Settings are stored per app: QSettings(org, app_name).
* Add pages with `shell.add_page(key, widget, title)` / `shell.show_page(key)`.
"""

from __future__ import annotations

import math
import sys
from dataclasses import dataclass, field
from string import Template
from typing import Any, Callable, Mapping

from PySide6.QtCore import (
    Property,
    QEasingCurve,
    QObject,
    QPoint,
    QPropertyAnimation,
    QRectF,
    QSettings,
    Qt,
    QTimer,
    Signal,
)
from PySide6.QtGui import (
    QAction,
    QColor,
    QFont,
    QFontDatabase,
    QKeySequence,
    QPainter,
    QPainterPath,
    QPen,
)
from PySide6.QtWidgets import (
    QApplication,
    QButtonGroup,
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QDoubleSpinBox,
    QFrame,
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QMainWindow,
    QPushButton,
    QScrollArea,
    QSpinBox,
    QStackedWidget,
    QStyledItemDelegate,
    QVBoxLayout,
    QWidget,
)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

BASE_POINT_SIZE = 10.0
ZOOM_MIN, ZOOM_MAX = 0.5, 2.0
DRAWER_MIN, DRAWER_MAX, DRAWER_DEFAULT = 180, 560, 360
FIELD_WIDTH = 360
SETTINGS_COLUMN_WIDTH = 640
HOME, SETTINGS = "main", "settings"


def shortcut_text(sequence: str) -> str:
    """Platform-native text for a shortcut (Ctrl+B -> ⌘B on macOS)."""
    return QKeySequence(sequence).toString(QKeySequence.SequenceFormat.NativeText)


# ---------------------------------------------------------------------------
# Themes
# ---------------------------------------------------------------------------


def _blend(a: str, b: str, t: float) -> str:
    ca, cb = QColor(a), QColor(b)

    def mix(x: int, y: int) -> int:
        return round(x + (y - x) * t)

    return QColor(
        mix(ca.red(), cb.red()), mix(ca.green(), cb.green()), mix(ca.blue(), cb.blue())
    ).name()


@dataclass(frozen=True)
class Theme:
    """A colour theme.

    Required colours: window, sidebar, card, border, text, muted.
    Optional (derived when omitted): accent, accent_text, hover, input.
    """

    key: str
    name: str
    mode: str  # "dark" | "light"
    colors: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        c = dict(self.colors)
        c.setdefault("accent", "#6c8cff")
        c.setdefault(
            "accent_text", "#0b0d12" if QColor(c["accent"]).lightnessF() > 0.6 else "#ffffff"
        )
        c.setdefault("hover", _blend(c["card"], c["text"], 0.07))
        c.setdefault(
            "input",
            _blend(c["window"], c["text"], 0.04) if self.mode == "dark" else c["card"],
        )
        object.__setattr__(self, "colors", c)


THEMES: dict[str, Theme] = {}


def register_theme(theme: Theme) -> Theme:
    """Add (or replace) a theme. Call before building the window."""
    THEMES[theme.key] = theme
    return theme


# >>> Paste your own themes here (or call register_theme() from your app). <<<
for _theme in (
    Theme("midnight", "Midnight", "dark", dict(
        window="#0f1117", sidebar="#0b0d12", card="#171a22", border="#262b36",
        text="#e6e8ee", muted="#8a92a6", accent="#6c8cff")),
    Theme("graphite", "Graphite", "dark", dict(
        window="#1c1c1e", sidebar="#151516", card="#262629", border="#3a3a3e",
        text="#f2f2f3", muted="#9a9aa0", accent="#ff9f43")),
    Theme("forest", "Forest", "dark", dict(
        window="#0f1714", sidebar="#0b110f", card="#16211d", border="#24352e",
        text="#e4efe9", muted="#86a094", accent="#4cc38a")),
    Theme("daylight", "Daylight", "light", dict(
        window="#f7f8fa", sidebar="#eceef2", card="#ffffff", border="#d9dce3",
        text="#1b1f29", muted="#6b7280", accent="#3b5bdb")),
    Theme("paper", "Paper", "light", dict(
        window="#faf7f2", sidebar="#f0ebe2", card="#fffdf9", border="#ded6c8",
        text="#2b2620", muted="#7a7164", accent="#b4531f")),
    Theme("sky", "Sky", "light", dict(
        window="#f3f8fc", sidebar="#e6eff7", card="#ffffff", border="#cfdeea",
        text="#12263a", muted="#5f7a92", accent="#0b84d8")),
):
    register_theme(_theme)


# ---------------------------------------------------------------------------
# Fonts
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class FontChoice:
    """A family + style pair. Empty family means 'system default'."""

    family: str = ""
    style: str = ""

    @property
    def label(self) -> str:
        if not self.family:
            return "System default"
        return f"{self.family} · {self.style}" if self.style else self.family


def make_font(choice: FontChoice | None = None, point_size: float | None = None) -> QFont:
    if choice is None or not choice.family:
        font = QFontDatabase.systemFont(QFontDatabase.SystemFont.GeneralFont)
    else:
        font = QFontDatabase.font(choice.family, choice.style, int(BASE_POINT_SIZE))
    if point_size:
        font.setPointSizeF(float(point_size))
    return font


# ---------------------------------------------------------------------------
# Preferences (typed, validated, observable, per-app)
# ---------------------------------------------------------------------------


@dataclass
class _Spec:
    default: Any
    kind: type
    lo: float | None = None
    hi: float | None = None
    choices: Any = None  # collection or zero-arg callable returning one


class Prefs(QObject):
    """Typed preference store backed by QSettings.

    * `prefs["key"]` reads, `prefs.set("key", value)` writes and validates.
    * `changed(key, value)` fires only when a value actually changes, so
      two-way bindings can never loop.
    * Apps add their own keys with `register()`.
    """

    changed = Signal(str, object)

    def __init__(self, org: str, app: str):
        super().__init__()
        self._qs = QSettings(org, app)
        self._specs: dict[str, _Spec] = {}
        self._values: dict[str, Any] = {}
        self.register("theme", "midnight", choices=lambda: THEMES.keys())
        self.register("ui_zoom", 1.0, lo=ZOOM_MIN, hi=ZOOM_MAX)
        self.register("ui_font_family", "")
        self.register("ui_font_style", "")
        self.register("drawer_expanded", True)
        self.register("drawer_width", DRAWER_DEFAULT, lo=DRAWER_MIN, hi=DRAWER_MAX)

    # -- schema
    def register(
        self,
        key: str,
        default: Any,
        *,
        kind: type | None = None,
        lo: float | None = None,
        hi: float | None = None,
        choices: Any = None,
    ) -> None:
        if key in self._specs:
            return
        spec = _Spec(default, kind or type(default), lo, hi, choices)
        self._specs[key] = spec
        raw = self._qs.value(key, default)
        self._values[key] = self._coerce(spec, raw)

    @staticmethod
    def _coerce(spec: _Spec, raw: Any) -> Any:
        if raw is None:
            return spec.default
        try:
            if spec.kind is bool:
                value: Any = (
                    raw.strip().lower() in ("1", "true", "yes", "on")
                    if isinstance(raw, str)
                    else bool(raw)
                )
            elif spec.kind is int:
                value = int(round(float(raw)))
            elif spec.kind is float:
                value = float(raw)
                if not math.isfinite(value):
                    return spec.default
            else:
                value = str(raw)
        except (TypeError, ValueError):
            return spec.default
        if spec.kind in (int, float):
            if spec.lo is not None:
                value = max(spec.lo, value)
            if spec.hi is not None:
                value = min(spec.hi, value)
            if spec.kind is int:
                value = int(value)
        if spec.choices is not None:
            allowed = spec.choices() if callable(spec.choices) else spec.choices
            if value not in allowed:
                return spec.default
        return value

    # -- access
    def __getitem__(self, key: str) -> Any:
        return self._values[key]

    def get(self, key: str, fallback: Any = None) -> Any:
        return self._values.get(key, fallback)

    def set(self, key: str, value: Any) -> bool:
        """Validate and store. Returns True if the value changed."""
        spec = self._specs[key]
        new = self._coerce(spec, value)
        old = self._values[key]
        same = (
            abs(old - new) < 1e-9
            if isinstance(new, float) and isinstance(old, float)
            else old == new
        )
        if same:
            return False
        self._values[key] = new
        self._qs.setValue(key, new)
        self.changed.emit(key, new)
        return True

    def sync(self) -> None:
        self._qs.sync()

    # -- window geometry
    def save_geometry(self, window: QMainWindow) -> None:
        self._qs.setValue("geometry", window.saveGeometry())

    def restore_geometry(self, window: QMainWindow) -> None:
        if self._qs.contains("geometry"):
            window.restoreGeometry(self._qs.value("geometry"))


# ---------------------------------------------------------------------------
# UI style: owns zoom, theme, font and the application stylesheet
# ---------------------------------------------------------------------------

_QSS = Template(
    """
QWidget { color: $text; }
QMainWindow, QDialog { background: $window; }
QStackedWidget > QWidget { background: $window; }
QLabel { background: transparent; }
QToolTip { background: $card; color: $text; border: 1px solid $border; padding: $p_s $p_m; }

#header { background: $window; border-bottom: 1px solid $border; }
#headerTitle { font-size: $fs_head; font-weight: 600; }
#headerButton { background: transparent; border: none; border-radius: $radius;
                padding: $p_s $p_m; color: $muted; }
#headerButton:hover { background: $hover; color: $text; }

#drawer { background: $sidebar; border-right: 1px solid $border; }
#drawerTitle { font-size: $fs_head; font-weight: 700; }
#drawerSettings { text-align: left; background: transparent; border: none;
                  border-radius: $radius; padding: $p_m $p_l; color: $muted; }
#drawerSettings:hover { background: $hover; color: $text; }
#drawerGrip { background: transparent; }
#drawerGrip:hover { background: $accent; }

#emptyTitle { font-size: $fs_h1; font-weight: 700; }
#emptyHint { color: $muted; }

QPushButton { background: $card; border: 1px solid $border; border-radius: $radius;
              padding: $p_s $p_l; }
QPushButton:hover { background: $hover; }
QPushButton:focus { border-color: $accent; }
QPushButton:disabled { color: $muted; }
QPushButton:default { background: $accent; color: $accent_text; border-color: $accent; }
#fontPicker { text-align: left; padding: $p_m $p_l; }

QLineEdit, QSpinBox, QDoubleSpinBox, QComboBox {
    background: $input; border: 1px solid $border; border-radius: $radius;
    padding: $p_s $p_m; selection-background-color: $accent; selection-color: $accent_text; }
QLineEdit:focus, QSpinBox:focus, QDoubleSpinBox:focus, QComboBox:focus { border-color: $accent; }

QCheckBox { spacing: $p_m; background: transparent; }
QCheckBox::indicator { width: $ind; height: $ind; border: 1px solid $border;
                       border-radius: 4px; background: $input; }
QCheckBox::indicator:hover { border-color: $accent; }
QCheckBox::indicator:checked { background: $accent; border-color: $accent; }

QListWidget { background: $input; border: 1px solid $border; border-radius: $radius;
              outline: 0; padding: 2px; }
QListWidget::item { padding: $p_s $p_m; border-radius: 4px; }
QListWidget::item:hover { background: $hover; }
QListWidget::item:selected { background: $accent; color: $accent_text; }

#fontPreview { background: $card; border: 1px solid $border; border-radius: $radius;
               padding: $p_l; }

QScrollArea { background: transparent; border: none; }
#settingsContent, #settingsColumn, #settingsSection { background: transparent; }
#settingsDivider { background: $border; }
#settingsHeading { font-size: $fs_h1; font-weight: 700; }
#sectionSub { color: $muted; }
#fieldLabel { color: $muted; font-size: $fs_small; }
#settingsJump { background: transparent; border: none; border-radius: $radius;
                padding: $p_s $p_m; color: $muted; }
#settingsJump:hover { background: $hover; color: $text; }

QScrollBar:vertical { background: transparent; width: $sb; margin: 0; }
QScrollBar:horizontal { background: transparent; height: $sb; margin: 0; }
QScrollBar::handle:vertical { background: $border; border-radius: $sb_r; min-height: 30px; }
QScrollBar::handle:horizontal { background: $border; border-radius: $sb_r; min-width: 30px; }
QScrollBar::handle:vertical:hover, QScrollBar::handle:horizontal:hover { background: $muted; }
QScrollBar::add-line, QScrollBar::sub-line { width: 0; height: 0; }
QScrollBar::add-page, QScrollBar::sub-page { background: none; }
"""
)


class UIStyle(QObject):
    """Single owner of theme, zoom and interface font.

    Listens to Prefs, coalesces bursts of changes into one restyle, and emits
    `changed` after the stylesheet/font were re-applied so custom-painted
    widgets can refresh.
    """

    changed = Signal()
    _KEYS = {"theme", "ui_zoom", "ui_font_family", "ui_font_style"}

    def __init__(self, prefs: Prefs):
        super().__init__()
        self.prefs = prefs
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(30)
        self._timer.timeout.connect(self.apply)
        prefs.changed.connect(self._on_pref)

    @property
    def theme(self) -> Theme:
        return THEMES.get(self.prefs["theme"]) or next(iter(THEMES.values()))

    @property
    def zoom(self) -> float:
        return float(self.prefs["ui_zoom"])

    @property
    def font_choice(self) -> FontChoice:
        return FontChoice(self.prefs["ui_font_family"], self.prefs["ui_font_style"])

    def s(self, value: float) -> int:
        """Scale a pixel size by the interface zoom."""
        return max(1, round(value * self.zoom))

    def _on_pref(self, key: str, _value: object) -> None:
        if key in self._KEYS:
            self._timer.start()

    def qss(self) -> str:
        z, s = self.zoom, self.s
        values = dict(self.theme.colors)
        values.update(
            p_s=f"{s(5)}px", p_m=f"{s(8)}px", p_l=f"{s(12)}px", radius=f"{s(8)}px",
            ind=f"{s(16)}px", sb=f"{s(10)}px", sb_r=f"{s(5)}px",
            fs_h1=f"{15 * z:.1f}pt", fs_head=f"{11.5 * z:.1f}pt", fs_small=f"{9 * z:.1f}pt",
        )
        return _QSS.safe_substitute(values)

    def apply(self) -> None:
        app = QApplication.instance()
        if app is None:
            return
        app.setFont(make_font(self.font_choice, BASE_POINT_SIZE * self.zoom))
        app.setStyleSheet(self.qss())
        self.changed.emit()


# ---------------------------------------------------------------------------
# Font picker dialog
# ---------------------------------------------------------------------------


class _FamilyDelegate(QStyledItemDelegate):
    """Paints each family name in its own typeface."""

    def initStyleOption(self, option, index) -> None:  # noqa: N802
        super().initStyleOption(option, index)
        family = index.data(Qt.ItemDataRole.UserRole)
        if family:
            font = QFont(option.font)
            font.setFamily(family)
            option.font = font


class FontPickerDialog(QDialog):
    """Search + family list + style list + live preview.

    `kind` is "interface" (every font) or "mono" (fixed-pitch fonts only).
    """

    SAMPLE = "The quick brown fox jumps over\nthe lazy dog  0123456789  Aa Bb Cc"

    def __init__(self, kind: str, parent: QWidget | None, initial: FontChoice, title: str):
        super().__init__(parent)
        self.setWindowTitle(title)
        self.resize(580, 540)
        self._initial = initial
        self._result = initial

        families = [f for f in QFontDatabase.families() if not f.startswith(".")]
        if kind == "mono":
            families = [f for f in families if QFontDatabase.isFixedPitch(f)]

        root = QVBoxLayout(self)
        root.setSpacing(10)

        self.search = QLineEdit()
        self.search.setPlaceholderText("Search fonts")
        self.search.setClearButtonEnabled(True)
        self.search.textChanged.connect(self._filter)
        root.addWidget(self.search)

        columns = QHBoxLayout()
        columns.setSpacing(12)
        left, right = QVBoxLayout(), QVBoxLayout()
        left.addWidget(self._caption("Family"))
        right.addWidget(self._caption("Style"))

        self.family_list = QListWidget()
        self.family_list.setItemDelegate(_FamilyDelegate(self.family_list))
        self.family_list.setUniformItemSizes(True)
        default_item = QListWidgetItem("System default")
        default_item.setData(Qt.ItemDataRole.UserRole, "")
        self.family_list.addItem(default_item)
        for family in families:
            item = QListWidgetItem(family)
            item.setData(Qt.ItemDataRole.UserRole, family)
            self.family_list.addItem(item)
        self.family_list.currentItemChanged.connect(self._on_family)
        self.family_list.itemDoubleClicked.connect(lambda _item: self.accept())
        left.addWidget(self.family_list)

        self.style_list = QListWidget()
        self.style_list.setMaximumWidth(190)
        self.style_list.currentItemChanged.connect(self._update_preview)
        right.addWidget(self.style_list)

        columns.addLayout(left, 3)
        columns.addLayout(right, 2)
        root.addLayout(columns, 1)

        self.preview = QLabel(self.SAMPLE)
        self.preview.setObjectName("fontPreview")
        self.preview.setWordWrap(True)
        self.preview.setMinimumHeight(110)
        self.preview.setAlignment(Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignLeft)
        root.addWidget(self.preview)

        buttons = QDialogButtonBox(
            QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel
        )
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("Select")
        buttons.button(QDialogButtonBox.StandardButton.Ok).setDefault(True)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        root.addWidget(buttons)

        self._select_initial()

    @staticmethod
    def _caption(text: str) -> QLabel:
        label = QLabel(text)
        label.setObjectName("fieldLabel")
        return label

    def _select_initial(self) -> None:
        row = 0
        for i in range(self.family_list.count()):
            if self.family_list.item(i).data(Qt.ItemDataRole.UserRole) == self._initial.family:
                row = i
                break
        self.family_list.setCurrentRow(row)
        self.family_list.scrollToItem(
            self.family_list.item(row), QListWidget.ScrollHint.PositionAtCenter
        )

    def _filter(self, text: str) -> None:
        needle = text.strip().lower()
        for i in range(1, self.family_list.count()):  # row 0 (default) always visible
            item = self.family_list.item(i)
            item.setHidden(bool(needle) and needle not in item.text().lower())

    def _on_family(self, item: QListWidgetItem | None, _prev=None) -> None:
        self.style_list.clear()
        family = item.data(Qt.ItemDataRole.UserRole) if item else ""
        self.style_list.setEnabled(bool(family))
        if family:
            styles = QFontDatabase.styles(family)
            self.style_list.addItems(styles)
            wanted = self._initial.style if family == self._initial.family else ""
            pick = 0
            for candidate in (wanted, "Regular", "Normal", "Book", "Roman"):
                if candidate and candidate in styles:
                    pick = styles.index(candidate)
                    break
            if styles:
                self.style_list.setCurrentRow(pick)
        self._update_preview()

    def _update_preview(self, *_args) -> None:
        item = self.family_list.currentItem()
        family = item.data(Qt.ItemDataRole.UserRole) if item else ""
        style_item = self.style_list.currentItem()
        style = style_item.text() if style_item and family else ""
        self._result = FontChoice(family, style)
        self.preview.setFont(make_font(self._result, 20))

    @classmethod
    def choose(
        cls,
        kind: str = "interface",
        parent: QWidget | None = None,
        *,
        initial: FontChoice | None = None,
        title: str = "Font",
    ) -> FontChoice | None:
        dialog = cls(kind, parent, initial or FontChoice(), title)
        if dialog.exec() == QDialog.DialogCode.Accepted:
            return dialog._result
        return None


# ---------------------------------------------------------------------------
# Drawer
# ---------------------------------------------------------------------------


class _Grip(QWidget):
    """Thin drag handle on the drawer's right edge. Double-click resets width."""

    def __init__(self, drawer: "Drawer"):
        super().__init__(drawer)
        self.setObjectName("drawerGrip")
        self.setAttribute(Qt.WidgetAttribute.WA_StyledBackground, True)
        self.setCursor(Qt.CursorShape.SizeHorCursor)
        self._drawer = drawer
        self._start: tuple[float, int] | None = None

    def mousePressEvent(self, event) -> None:  # noqa: N802
        if event.button() == Qt.MouseButton.LeftButton:
            self._start = (event.globalPosition().x(), self._drawer.width())
            event.accept()

    def mouseMoveEvent(self, event) -> None:  # noqa: N802
        if self._start is not None:
            x0, w0 = self._start
            self._drawer.drag_to(int(w0 + event.globalPosition().x() - x0))

    def mouseReleaseEvent(self, event) -> None:  # noqa: N802
        if self._start is not None:
            self._start = None
            self._drawer.commit_drag()

    def mouseDoubleClickEvent(self, event) -> None:  # noqa: N802
        self._drawer.widthCommitted.emit(DRAWER_DEFAULT)


class Drawer(QFrame):
    """Collapsible, resizable side drawer.

    The inner content keeps its full width while the frame animates open or
    closed, so nothing reflows mid-animation.
    """

    widthCommitted = Signal(int)  # user finished dragging / reset the width
    settingsRequested = Signal()

    GRIP = 6

    def __init__(self, title: str):
        super().__init__()
        self.setObjectName("drawer")
        self._full = DRAWER_DEFAULT
        self._expanded = True
        self._visible = DRAWER_DEFAULT
        self.setFixedWidth(DRAWER_DEFAULT)

        self.content = QWidget(self)
        layout = QVBoxLayout(self.content)
        layout.setContentsMargins(14, 14, 14, 14)
        layout.setSpacing(10)
        self.title_label = QLabel(title)
        self.title_label.setObjectName("drawerTitle")
        layout.addWidget(self.title_label)
        self.body = QVBoxLayout()
        self.body.setContentsMargins(0, 0, 0, 0)
        layout.addLayout(self.body, 1)
        self.settings_button = QPushButton("⚙  Settings & more")
        self.settings_button.setObjectName("drawerSettings")
        self.settings_button.setCursor(Qt.CursorShape.PointingHandCursor)
        self.settings_button.clicked.connect(self.settingsRequested)
        layout.addWidget(self.settings_button)

        self._grip = _Grip(self)
        self._anim = QPropertyAnimation(self, b"visibleWidth", self)
        self._anim.setDuration(180)
        self._anim.setEasingCurve(QEasingCurve.Type.OutCubic)

    # -- animated property
    def _get_visible_width(self) -> int:
        return self._visible

    def _set_visible_width(self, value: int) -> None:
        self._visible = max(0, int(value))
        self.setFixedWidth(self._visible)
        self.setVisible(self._visible > 0)
        self._layout_children()

    visibleWidth = Property(int, _get_visible_width, _set_visible_width)

    @property
    def expanded(self) -> bool:
        return self._expanded

    @property
    def full_width(self) -> int:
        return self._full

    def _layout_children(self) -> None:
        self.content.setGeometry(0, 0, self._full, self.height())
        self._grip.setGeometry(self.width() - self.GRIP, 0, self.GRIP, self.height())
        self._grip.setVisible(self._visible > self.GRIP * 2)

    def resizeEvent(self, event) -> None:  # noqa: N802
        super().resizeEvent(event)
        self._layout_children()

    # -- content
    def set_body(self, widget: QWidget | None) -> None:
        while self.body.count():
            item = self.body.takeAt(0)
            if item.widget() is not None:
                item.widget().setParent(None)
        if widget is not None:
            self.body.addWidget(widget)

    # -- state
    def set_state(self, width: int, expanded: bool, animate: bool = True) -> None:
        width = max(DRAWER_MIN, min(DRAWER_MAX, int(width)))
        if width == self._full and expanded == self._expanded:
            return
        self._full, self._expanded = width, expanded
        target = width if expanded else 0
        self._anim.stop()
        if animate and self.window().isVisible():
            self._anim.setStartValue(self._visible)
            self._anim.setEndValue(target)
            self._anim.start()
        else:
            self._set_visible_width(target)
        self._layout_children()

    def drag_to(self, width: int) -> None:
        width = max(DRAWER_MIN, min(DRAWER_MAX, width))
        self._anim.stop()
        self._full = width
        self._set_visible_width(width)

    def commit_drag(self) -> None:
        self.widthCommitted.emit(self._full)


# ---------------------------------------------------------------------------
# Settings panel
# ---------------------------------------------------------------------------


class ThemeCard(QPushButton):
    """Clickable preview of a theme: drawer, header and main surfaces."""

    def __init__(self, theme: Theme, ui: UIStyle):
        super().__init__()
        self.theme, self.ui = theme, ui
        self.setCheckable(True)
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setAttribute(Qt.WidgetAttribute.WA_Hover, True)
        self.setAccessibleName(f"{theme.name} theme")
        self.setToolTip(theme.name)
        self.rescale()

    def rescale(self) -> None:
        self.setFixedSize(self.ui.s(170), self.ui.s(110))
        self.update()

    def paintEvent(self, _event) -> None:  # noqa: N802
        c, s = self.theme.colors, self.ui.s
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        rect = QRectF(self.rect()).adjusted(2, 2, -2, -2)
        radius = s(10)

        path = QPainterPath()
        path.addRoundedRect(rect, radius, radius)
        painter.setClipPath(path)
        side, band = rect.width() * 0.28, s(18)
        painter.fillRect(rect, QColor(c["window"]))
        painter.fillRect(QRectF(rect.left(), rect.top(), side, rect.height()), QColor(c["sidebar"]))
        painter.fillRect(
            QRectF(rect.left() + side, rect.top(), rect.width() - side, band), QColor(c["card"])
        )
        painter.setClipping(False)

        checked, focused = self.isChecked(), self.hasFocus()
        if checked or focused:
            pen = QPen(QColor(c["accent"]), 2)
        else:
            pen = QPen(QColor(c["muted"] if self.underMouse() else c["border"]), 1)
        painter.setPen(pen)
        painter.setBrush(Qt.BrushStyle.NoBrush)
        painter.drawPath(path)

        body = QRectF(rect.left() + side, rect.top() + band, rect.width() - side, rect.height() - band)
        base = QApplication.font().pointSizeF()
        font = QFont(painter.font())
        font.setPointSizeF(base * 1.15)
        font.setWeight(QFont.Weight.DemiBold)
        painter.setFont(font)
        painter.setPen(QColor(c["text"]))
        painter.drawText(
            QRectF(body.left(), body.top(), body.width(), body.height() - s(22)),
            Qt.AlignmentFlag.AlignCenter,
            self.theme.name,
        )
        font.setPointSizeF(base * 0.85)
        font.setWeight(QFont.Weight.Normal)
        painter.setFont(font)
        painter.setPen(QColor(c["muted"]))
        painter.drawText(
            QRectF(body.left(), body.bottom() - s(26), body.width(), s(16)),
            Qt.AlignmentFlag.AlignCenter,
            self.theme.mode.capitalize(),
        )
        painter.end()


SectionBuilder = Callable[[QVBoxLayout], None]


class SettingsPage(QWidget):
    """Scrollable settings with a section registry and a generated jump bar.

    Apps extend it with `add_section(title, subtitle, builder)` and wire
    widgets to preferences with `bind(widget, key)`.
    """

    def __init__(self, prefs: Prefs, ui: UIStyle):
        super().__init__()
        self.setObjectName("settingsPage")
        self.prefs, self.ui = prefs, ui
        self._sections: dict[str, QWidget] = {}
        self._fields: list[QWidget] = []
        self.cards: dict[str, ThemeCard] = {}

        self.scroll = QScrollArea()
        self.scroll.setWidgetResizable(True)
        self.scroll.setFrameShape(QFrame.Shape.NoFrame)
        self.scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.scroll.viewport().setAutoFillBackground(False)

        content = QWidget()
        content.setObjectName("settingsContent")
        outer = QHBoxLayout(content)
        outer.setContentsMargins(0, 0, 0, 0)
        self.column = QWidget()
        self.column.setObjectName("settingsColumn")
        column_layout = QVBoxLayout(self.column)
        column_layout.setContentsMargins(44, 18, 44, 64)
        column_layout.setSpacing(0)
        outer.addStretch(1)
        outer.addWidget(self.column, 1)
        outer.addStretch(1)

        self._jump = QHBoxLayout()
        self._jump.setContentsMargins(0, 0, 0, 0)
        self._jump.setSpacing(2)
        self._jump.addStretch(1)
        self.jump_bar = QWidget()
        self.jump_bar.setLayout(self._jump)
        column_layout.addWidget(self.jump_bar)
        column_layout.addSpacing(26)
        self._sections_layout = QVBoxLayout()
        self._sections_layout.setContentsMargins(0, 0, 0, 0)
        self._sections_layout.setSpacing(0)
        column_layout.addLayout(self._sections_layout)
        column_layout.addStretch(1)

        self.scroll.setWidget(content)
        root = QVBoxLayout(self)
        root.setContentsMargins(0, 0, 0, 0)
        root.addWidget(self.scroll)

        self.add_section("Appearance", "Choose a theme for the whole app.", self._build_appearance)
        self.add_section(
            "Interface",
            "Font, scale and drawer behaviour. The drawer remembers its last width and state.",
            self._build_interface,
        )

        prefs.changed.connect(self._on_pref)
        ui.changed.connect(self._refresh_scaled)
        self._refresh_scaled()

    # -- public extension API ------------------------------------------------
    def add_section(self, title: str, subtitle: str, builder: SectionBuilder) -> QWidget:
        holder = QWidget()
        holder.setObjectName("settingsSection")
        outer = QVBoxLayout(holder)
        outer.setContentsMargins(0, 0, 0, 0)
        outer.setSpacing(0)
        if self._sections:
            outer.addSpacing(30)
        divider = QFrame()
        divider.setObjectName("settingsDivider")
        divider.setFixedHeight(1)
        outer.addWidget(divider)
        outer.addSpacing(22)
        heading = QLabel(title)
        heading.setObjectName("settingsHeading")
        sub = QLabel(subtitle)
        sub.setObjectName("sectionSub")
        sub.setWordWrap(True)
        outer.addWidget(heading)
        outer.addSpacing(6)
        outer.addWidget(sub)
        outer.addSpacing(14)
        body = QVBoxLayout()
        body.setContentsMargins(0, 0, 0, 0)
        body.setSpacing(6)
        outer.addLayout(body)

        self._sections[title] = holder
        self._sections_layout.addWidget(holder)

        button = QPushButton(title)
        button.setObjectName("settingsJump")
        button.setCursor(Qt.CursorShape.PointingHandCursor)
        button.clicked.connect(lambda _checked=False, t=title: self._jump_to(t))
        self._jump.insertWidget(self._jump.count() - 1, button)
        self.jump_bar.setVisible(len(self._sections) > 1)

        builder(body)
        return holder

    def add_field(self, layout: QVBoxLayout, label: str, widget: QWidget) -> None:
        """Label + fixed-width control, left aligned. Keeps all fields consistent."""
        layout.addWidget(self._field_label(label))
        widget.setFixedWidth(self.ui.s(FIELD_WIDTH))
        row = QHBoxLayout()
        row.setContentsMargins(0, 0, 0, 0)
        row.addWidget(widget)
        row.addStretch(1)
        layout.addLayout(row)
        layout.addSpacing(8)
        self._fields.append(widget)

    def bind(
        self,
        widget: QWidget,
        key: str,
        *,
        to_pref: Callable[[Any], Any] = lambda v: v,
        from_pref: Callable[[Any], Any] = lambda v: v,
    ) -> None:
        """Two-way bind a widget to a preference (no feedback loops)."""
        if isinstance(widget, QCheckBox):
            signal, get, put = widget.toggled, widget.isChecked, widget.setChecked
        elif isinstance(widget, (QSpinBox, QDoubleSpinBox)):
            signal, get, put = widget.valueChanged, widget.value, widget.setValue
        elif isinstance(widget, QLineEdit):
            signal, get, put = widget.editingFinished, widget.text, widget.setText
        elif isinstance(widget, QComboBox):
            signal, get, put = widget.currentTextChanged, widget.currentText, widget.setCurrentText
        else:
            raise TypeError(f"Cannot bind {type(widget).__name__}")

        def push(*_args) -> None:
            self.prefs.set(key, to_pref(get()))

        def pull(changed_key: str, value: Any) -> None:
            if changed_key != key:
                return
            try:
                widget.blockSignals(True)
                put(from_pref(value))
                widget.blockSignals(False)
            except RuntimeError:  # widget was deleted
                self.prefs.changed.disconnect(pull)

        widget.blockSignals(True)
        put(from_pref(self.prefs[key]))
        widget.blockSignals(False)
        signal.connect(push)
        self.prefs.changed.connect(pull)

    # -- internals -----------------------------------------------------------
    @staticmethod
    def _field_label(text: str) -> QLabel:
        label = QLabel(text)
        label.setObjectName("fieldLabel")
        return label

    def _jump_to(self, title: str) -> None:
        section = self._sections.get(title)
        if section is None:
            return
        if title == next(iter(self._sections)):
            self.scroll.verticalScrollBar().setValue(0)
            return
        offset = section.mapTo(self.scroll.widget(), QPoint(0, 0)).y() - 16
        self.scroll.verticalScrollBar().setValue(max(0, offset))

    def _build_appearance(self, layout: QVBoxLayout) -> None:
        grid = QGridLayout()
        grid.setHorizontalSpacing(12)
        grid.setVerticalSpacing(12)
        group = QButtonGroup(self)
        group.setExclusive(True)
        for index, theme in enumerate(THEMES.values()):
            card = ThemeCard(theme, self.ui)
            card.clicked.connect(lambda _=False, key=theme.key: self.prefs.set("theme", key))
            group.addButton(card)
            self.cards[theme.key] = card
            grid.addWidget(card, index // 3, index % 3)
        grid.setColumnStretch(3, 1)
        layout.addLayout(grid)
        self._sync_theme()

    def _build_interface(self, layout: QVBoxLayout) -> None:
        self.font_button = QPushButton()
        self.font_button.setObjectName("fontPicker")
        self.font_button.setCursor(Qt.CursorShape.PointingHandCursor)
        self.font_button.clicked.connect(self._pick_font)
        self.add_field(layout, "Interface font", self.font_button)

        scale = QDoubleSpinBox()
        scale.setRange(ZOOM_MIN * 100, ZOOM_MAX * 100)
        scale.setSingleStep(5)
        scale.setDecimals(0)
        scale.setSuffix("%")
        scale.setKeyboardTracking(False)  # apply on Enter / blur, not per keystroke
        self.bind(scale, "ui_zoom", to_pref=lambda v: round(v / 100, 3), from_pref=lambda v: v * 100)
        self.add_field(layout, "Interface scale", scale)

        width = QSpinBox()
        width.setRange(DRAWER_MIN, DRAWER_MAX)
        width.setSuffix(" px")
        width.setKeyboardTracking(False)
        self.bind(width, "drawer_width")
        self.add_field(layout, "Drawer width", width)

        expanded = QCheckBox("Drawer expanded")
        self.bind(expanded, "drawer_expanded")
        layout.addWidget(expanded)

    def _pick_font(self) -> None:
        choice = FontPickerDialog.choose(
            "interface", self, initial=self.ui.font_choice, title="Interface Font"
        )
        if choice is None:
            return
        self.prefs.set("ui_font_family", choice.family)
        self.prefs.set("ui_font_style", choice.style)

    def _refresh_font_button(self) -> None:
        choice = self.ui.font_choice
        button = self.font_button
        button.setFont(make_font(choice, QApplication.font().pointSizeF() * 1.05))
        room = button.width() - self.ui.s(28)
        button.setText(button.fontMetrics().elidedText(choice.label, Qt.TextElideMode.ElideRight, room))
        button.setToolTip(f"Interface font: {choice.label}")

    def _sync_theme(self) -> None:
        card = self.cards.get(self.prefs["theme"])
        if card is not None:
            card.setChecked(True)

    def _refresh_scaled(self) -> None:
        self.column.setMaximumWidth(self.ui.s(SETTINGS_COLUMN_WIDTH))
        for widget in self._fields:
            widget.setFixedWidth(self.ui.s(FIELD_WIDTH))
        for card in self.cards.values():
            card.rescale()
        self._refresh_font_button()

    def _on_pref(self, key: str, _value: object) -> None:
        if key == "theme":
            self._sync_theme()
        elif key in ("ui_font_family", "ui_font_style"):
            self._refresh_font_button()


# ---------------------------------------------------------------------------
# Shell window
# ---------------------------------------------------------------------------


class AppShell(QMainWindow):
    """Drawer + header + page stack + settings. Subclass and override hooks.

    Hooks (all optional):
        build_main_page()                    -> QWidget
        build_drawer_body()                  -> QWidget | None
        build_settings_sections(settings)    -> None  (call settings.add_section)
    """

    pageChanged = Signal(str)

    def __init__(self, prefs: Prefs, ui: UIStyle, title: str | None = None):
        super().__init__()
        self.prefs, self.ui = prefs, ui
        self._pages: dict[str, tuple[QWidget, str]] = {}
        self._return_page = HOME
        self.current_page = HOME
        self.setWindowTitle(title or QApplication.applicationName() or "App")
        self.setMinimumSize(720, 480)
        self.resize(1100, 720)

        root = QWidget()
        self.setCentralWidget(root)
        row = QHBoxLayout(root)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(0)

        self.drawer = Drawer(self.windowTitle())
        self.drawer.settingsRequested.connect(self.toggle_settings)
        self.drawer.widthCommitted.connect(lambda w: self.prefs.set("drawer_width", w))
        row.addWidget(self.drawer)

        right = QWidget()
        column = QVBoxLayout(right)
        column.setContentsMargins(0, 0, 0, 0)
        column.setSpacing(0)
        column.addWidget(self._build_header())
        self.stack = QStackedWidget()
        column.addWidget(self.stack, 1)
        row.addWidget(right, 1)

        self._build_actions()

        # Hooks
        self.drawer.set_body(self.build_drawer_body())
        self.add_page(HOME, self.build_main_page(), self.windowTitle())
        self.settings_page = SettingsPage(prefs, ui)
        self.add_page(SETTINGS, self.settings_page, "Settings")
        self.build_settings_sections(self.settings_page)

        self.drawer.set_state(prefs["drawer_width"], prefs["drawer_expanded"], animate=False)
        prefs.changed.connect(self._on_pref)
        self.show_page(HOME)

    # -- hooks ---------------------------------------------------------------
    def build_main_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(24, 24, 24, 24)
        layout.addStretch(1)
        title = QLabel("Blank page")
        title.setObjectName("emptyTitle")
        title.setAlignment(Qt.AlignmentFlag.AlignCenter)
        hint = QLabel(
            f"Toggle the drawer with the button or {shortcut_text('Ctrl+B')}. "
            f"Settings live under “Settings & more” ({shortcut_text('Ctrl+,')})."
        )
        hint.setObjectName("emptyHint")
        hint.setAlignment(Qt.AlignmentFlag.AlignCenter)
        hint.setWordWrap(True)
        layout.addWidget(title)
        layout.addWidget(hint)
        layout.addStretch(1)
        return page

    def build_drawer_body(self) -> QWidget | None:
        return None

    def build_settings_sections(self, settings: SettingsPage) -> None:
        pass

    # -- chrome --------------------------------------------------------------
    def _build_header(self) -> QWidget:
        header = QFrame()
        header.setObjectName("header")
        layout = QHBoxLayout(header)
        layout.setContentsMargins(10, 8, 14, 8)
        layout.setSpacing(6)

        self.toggle_button = QPushButton("☰")
        self.toggle_button.setObjectName("headerButton")
        self.toggle_button.setCursor(Qt.CursorShape.PointingHandCursor)
        self.toggle_button.setToolTip(f"Toggle drawer ({shortcut_text('Ctrl+B')})")
        self.toggle_button.clicked.connect(self.toggle_drawer)
        self.back_button = QPushButton("‹  Back")
        self.back_button.setObjectName("headerButton")
        self.back_button.setCursor(Qt.CursorShape.PointingHandCursor)
        self.back_button.clicked.connect(self.go_back)
        self.page_title = QLabel()
        self.page_title.setObjectName("headerTitle")
        self.header_extras = QHBoxLayout()
        self.header_extras.setSpacing(6)

        layout.addWidget(self.toggle_button)
        layout.addWidget(self.back_button)
        layout.addWidget(self.page_title)
        layout.addStretch(1)
        layout.addLayout(self.header_extras)
        return header

    def _build_actions(self) -> None:
        def action(text: str, key: str, slot: Callable[[], None]) -> None:
            act = QAction(text, self)
            act.setShortcut(QKeySequence(key))
            act.setShortcutContext(Qt.ShortcutContext.WindowShortcut)
            act.triggered.connect(slot)
            self.addAction(act)

        action("Toggle Drawer", "Ctrl+B", self.toggle_drawer)
        action("Settings", "Ctrl+,", self.toggle_settings)
        action("Close Settings", "Esc", self._escape)
        action("Zoom In", "Ctrl+=", lambda: self._zoom_by(0.1))
        action("Zoom Out", "Ctrl+-", lambda: self._zoom_by(-0.1))
        action("Reset Zoom", "Ctrl+0", lambda: self.prefs.set("ui_zoom", 1.0))

    def _zoom_by(self, delta: float) -> None:
        self.prefs.set("ui_zoom", round(self.prefs["ui_zoom"] + delta, 2))

    def _escape(self) -> None:
        if self.current_page == SETTINGS:
            self.close_settings()

    # -- public API ----------------------------------------------------------
    def add_page(self, key: str, widget: QWidget, title: str | None = None) -> None:
        widget.setAttribute(Qt.WidgetAttribute.WA_StyledBackground, True)
        self._pages[key] = (widget, title or key.title())
        self.stack.addWidget(widget)

    def show_page(self, key: str) -> None:
        widget, title = self._pages[key]
        if key != SETTINGS:
            self._return_page = key
        self.current_page = key
        self.stack.setCurrentWidget(widget)
        self.page_title.setText(title)
        self.back_button.setVisible(key != HOME)
        self.pageChanged.emit(key)

    def set_page_title(self, key: str, title: str) -> None:
        widget, _ = self._pages[key]
        self._pages[key] = (widget, title)
        if self.current_page == key:
            self.page_title.setText(title)

    def add_header_widget(self, widget: QWidget) -> None:
        self.header_extras.addWidget(widget)

    def go_back(self) -> None:
        self.show_page(self._return_page if self.current_page == SETTINGS else HOME)

    def open_settings(self) -> None:
        self.show_page(SETTINGS)

    def close_settings(self) -> None:
        self.show_page(self._return_page)

    def toggle_settings(self) -> None:
        self.close_settings() if self.current_page == SETTINGS else self.open_settings()

    def toggle_drawer(self) -> None:
        self.prefs.set("drawer_expanded", not self.drawer.expanded)

    def set_drawer_body(self, widget: QWidget | None) -> None:
        self.drawer.set_body(widget)

    # -- events --------------------------------------------------------------
    def _on_pref(self, key: str, _value: object) -> None:
        if key in ("drawer_width", "drawer_expanded"):
            self.drawer.set_state(self.prefs["drawer_width"], self.prefs["drawer_expanded"])

    def closeEvent(self, event) -> None:  # noqa: N802
        self.prefs.save_geometry(self)
        self.prefs.sync()
        super().closeEvent(event)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


def run(
    window_cls: type[AppShell] = AppShell,
    *,
    app_name: str = "Rama Base",
    org: str = "Rama",
    argv: list[str] | None = None,
    **window_kwargs: Any,
) -> int:
    """Create the app, apply theme/font BEFORE any widget exists, show the window."""
    qapp = QApplication.instance() or QApplication(list(argv) if argv is not None else sys.argv[:1])
    qapp.setApplicationName(app_name)
    qapp.setOrganizationName(org)

    prefs = Prefs(org, app_name)
    ui = UIStyle(prefs)
    ui.apply()

    window = window_cls(prefs, ui, title=app_name, **window_kwargs)
    prefs.restore_geometry(window)
    window.show()
    return qapp.exec()


if __name__ == "__main__":
    raise SystemExit(run(AppShell, app_name="Rama Base"))