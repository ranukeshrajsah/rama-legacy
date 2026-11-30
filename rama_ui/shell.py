"""Reusable PySide6 window chrome for Rama desktop applications.

RamaShellWindow is now backed by ``shell3.AppShell``: the window gets the
shell3 title bar, icon rail, drawer and settings page, while subclasses keep
the legacy API (``main_layout``, ``navigation_buttons``, ``set_active_page``,
``set_status``, ``navigationRequested``).
"""
from __future__ import annotations

from collections.abc import Sequence

from PySide6.QtCore import Qt, Signal
from PySide6.QtGui import QFont
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from rama_shell2 import SETTINGS, AppShell, Prefs, UIStyle

RAMA_PALETTE = {
    "background": "#0b0d10",
    "sidebar": "#0e1115",
    "panel": "#13171c",
    "panel_alt": "#181d23",
    "line": "#252b33",
    "text": "#e8edf2",
    "muted": "#8e98a4",
    "accent": "#57d4a2",
    "accent_dark": "#14382e",
    "blue": "#81b5ff",
    "amber": "#f0b967",
    "red": "#ee7883",
    "button_hover": "#232a32",
    "disabled": "#5a626c",
    "accent_border": "#285a49",
    "accent_hover": "#1c4d3e",
    "nav_hover": "#1b2128",
    "nav_active": "#1c252c",
    "selection": "#234238",
}

RAMA_THEMES = {
    "Dark": RAMA_PALETTE,
    "Light": {
        "background": "#f5f7f8",
        "sidebar": "#eef1f3",
        "panel": "#ffffff",
        "panel_alt": "#eef2f5",
        "line": "#d5dde3",
        "text": "#1c252d",
        "muted": "#586774",
        "accent": "#187653",
        "accent_dark": "#e2f4ec",
        "blue": "#2462a6",
        "amber": "#8a5412",
        "red": "#b42331",
        "button_hover": "#e2e8ed",
        "disabled": "#a7b0b8",
        "accent_border": "#b3dbc8",
        "accent_hover": "#c9ecdc",
        "nav_hover": "#e4ecef",
        "nav_active": "#d7ebe2",
        "selection": "#cbe8db",
    },
}

NavigationItem = tuple[str, str, str]


class RamaShellWindow(AppShell):
    """shell3 window chrome with the legacy RamaShellWindow API.

    Subclasses build their UI into ``self.main_layout`` inside
    ``self.main_panel`` and wire navigation through
    ``self.navigationRequested`` / ``self.set_active_page``.
    """

    navigationRequested = Signal(str)

    def __init__(
        self,
        *,
        window_title: str,
        subtitle: str,
        project_name: str,
        navigation: Sequence[NavigationItem],
        size: tuple[int, int] = (1200, 800),
        minimum_size: tuple[int, int] = (900, 600),
    ):
        # Must exist before AppShell.__init__ runs the build_* hooks.
        self._rs_title = window_title
        self._rs_subtitle = subtitle
        self._rs_project = project_name
        self._rs_navigation = list(navigation)
        self.navigation_buttons: dict[str, QPushButton] = {}
        self._status_active = False
        self._status_working = False
        self._theme = "Dark"
        self._font_family = "Arial"
        self._font_size = 12
        prefs = Prefs("Rama", window_title)
        ui = UIStyle(prefs)
        ui.apply()
        super().__init__(prefs, ui, title=window_title)
        self.resize(*size)
        self.setMinimumSize(*minimum_size)
        self.ui.add_qss(self._chrome_qss())

    # -- AppShell hooks -----------------------------------------------------
    def build_main_page(self) -> QWidget:
        page = QWidget()
        layout = QVBoxLayout(page)
        layout.setContentsMargins(22, 16, 22, 20)
        layout.setSpacing(12)

        head = QHBoxLayout()
        head.setSpacing(10)
        subtitle = QLabel(self._rs_subtitle)
        subtitle.setObjectName("rsSubtitle")
        head.addWidget(subtitle, 1)
        self.status_dot = QLabel("●")
        self.status_dot.setObjectName("rsStatusDot")
        head.addWidget(self.status_dot)
        self.header_status = QLabel("READY")
        self.header_status.setObjectName("rsHeaderStatus")
        head.addWidget(self.header_status)
        layout.addLayout(head)

        self.main_panel = QWidget()
        self.main_layout = QVBoxLayout(self.main_panel)
        self.main_layout.setContentsMargins(0, 0, 0, 0)
        self.main_layout.setSpacing(14)
        layout.addWidget(self.main_panel, 1)
        return page

    def build_drawer_body(self) -> QWidget | None:
        widget = QWidget()
        layout = QVBoxLayout(widget)
        layout.setContentsMargins(8, 0, 0, 0)
        layout.setSpacing(4)
        eyebrow = QLabel("WORKSPACE")
        eyebrow.setObjectName("eyebrow")
        eyebrow.setContentsMargins(0, 0, 0, 7)
        layout.addWidget(eyebrow)
        for key, label, number in self._rs_navigation:
            button = QPushButton(f"{number}    {label}")
            button.setObjectName("rsNavButton")
            button.setCheckable(True)
            button.setCursor(Qt.CursorShape.PointingHandCursor)
            button.clicked.connect(
                lambda _checked=False, page=key: self.navigationRequested.emit(page)
            )
            layout.addWidget(button)
            self.navigation_buttons[key] = button
        layout.addStretch(1)
        project = QLabel(f"PROJECT\n{self._rs_project}")
        project.setObjectName("rsProject")
        project.setWordWrap(True)
        layout.addWidget(project)
        return widget

    # -- legacy API -----------------------------------------------------------
    def set_active_page(self, page: str) -> None:
        for key, button in self.navigation_buttons.items():
            button.setChecked(key == page)

    def set_status(self, message: str, *, active: bool = False, working: bool = False) -> None:
        self._status_active = active
        self._status_working = working
        if hasattr(self, "header_status"):
            self.header_status.setText(message)
            self._update_status_color()

    def _update_status_color(self) -> None:
        c = self.ui.colors
        color = (
            c.get("amber", c["accent"]) if self._status_working
            else c["accent"] if self._status_active
            else c["muted"]
        )
        self.header_status.setStyleSheet(f"color: {color}; font-weight: 700;")
        self.status_dot.setStyleSheet(f"color: {color};")

    def appearance_overrides(self, palette: dict[str, str]) -> str:
        return ""

    def _set_appearance(self, theme: str, font_family: str, font_size: int) -> None:
        if theme in RAMA_THEMES:
            self._theme = theme
        if font_family.strip():
            self._font_family = font_family
        self._font_size = min(24, max(8, int(font_size)))

    # -- styling ---------------------------------------------------------------
    @staticmethod
    def _chrome_qss() -> str:
        return """
QLabel#rsSubtitle { color: $muted; font-size: $fs_sub; }
QLabel#rsStatusDot { color: $muted; }
QLabel#rsHeaderStatus { color: $muted; font-size: $fs_sub; font-weight: 700; }
QLabel#rsProject { color: $muted; font-size: $fs_small; padding: $p_s; }
QPushButton#rsNavButton { text-align: left; background: transparent; color: $muted;
    border: 1px solid transparent; border-radius: $radius; padding: $p_s $p_m; }
QPushButton#rsNavButton:hover { background: $hover; color: $text; }
QPushButton#rsNavButton:checked { background: $hover; color: $accent; }
"""

    @staticmethod
    def stylesheet(palette: dict[str, str] | None = None, font_size: int = 12) -> str:
        c = palette or RAMA_PALETTE
        scale = font_size / 12

        def px(value: int) -> int:
            return max(8, round(value * scale))

        return f"""
            QWidget {{ color: {c['text']}; }}
            QFrame {{ background: {c['panel']}; border: 1px solid {c['line']}; border-radius: 10px; }}
            QLabel#brandMark {{ color: {c['accent']}; font-size: {px(24)}px; font-weight: 800; }}
            QLabel#brandTitle {{ color: {c['text']}; font-size: {px(14)}px; font-weight: 700; }}
            QLabel#mutedLabel, QLabel#muted {{ color: {c['muted']}; }}
            QLabel#statusDot {{ color: {c['muted']}; font-size: {px(13)}px; }}
            QLabel#headerStatus {{ color: {c['muted']}; font-size: {px(10)}px; font-weight: 700; }}
            QPushButton {{ background: {c['panel_alt']}; color: {c['text']}; border: 1px solid {c['line']};
                border-radius: 7px; padding: 8px 12px; font-weight: 600; }}
            QPushButton:hover {{ background: {c['button_hover']}; }}
            QPushButton:disabled {{ color: {c['disabled']}; background: {c['panel']}; }}
            QPushButton#primaryButton {{ background: {c['accent_dark']}; color: {c['accent']}; border-color: {c['accent_border']}; }}
            QPushButton#primaryButton:hover {{ background: {c['accent_hover']}; }}
            QFrame#modelBar, QFrame#card {{ background: {c['panel']}; border: 1px solid {c['line']}; border-radius: 10px; }}
            QFrame#hero {{ background: {c['sidebar']}; border: 1px solid {c['line']}; border-radius: 14px; }}
            QFrame#divider {{ background: {c['line']}; border: 0; }}
            QLabel#pageEyebrow {{ color: {c['accent']}; font-size: {px(9)}px; font-weight: 700; letter-spacing: 1px; }}
            QLabel#pageTitle {{ color: {c['text']}; font-size: {px(24)}px; font-weight: 700; }}
            QLabel#sectionTitle {{ color: {c['text']}; font-size: {px(16)}px; font-weight: 700; }}
            QLabel#cardTitle {{ color: {c['text']}; font-size: {px(12)}px; font-weight: 700; }}
            QLabel#metric {{ color: {c['text']}; font-size: {px(19)}px; font-weight: 700; }}
            QLabel#accent {{ color: {c['accent']}; font-weight: 700; }}
            QLineEdit, QComboBox, QSpinBox, QDoubleSpinBox, QPlainTextEdit, QTableWidget {{
                background: {c['panel_alt']}; color: {c['text']}; border: 1px solid {c['line']};
                border-radius: 6px; padding: 6px; selection-background-color: {c['selection']}; }}
            QComboBox QAbstractItemView {{ background: {c['panel_alt']}; color: {c['text']}; selection-background-color: {c['selection']}; }}
            QTableWidget {{ gridline-color: {c['line']}; alternate-background-color: {c['panel']}; }}
            QHeaderView::section {{ background: {c['panel_alt']}; color: {c['muted']}; border: 0;
                border-bottom: 1px solid {c['line']}; padding: 7px; font-weight: 700; }}
            QProgressBar {{ background: {c['panel_alt']}; color: {c['text']}; border: 0; border-radius: 4px; height: 8px; }}
            QProgressBar::chunk {{ background: {c['accent']}; border-radius: 4px; }}
            QScrollArea {{ background: transparent; border: 0; }}
            QCheckBox {{ spacing: 7px; }}
        """
