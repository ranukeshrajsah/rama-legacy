"""Rama Text Editor — standalone .txt editor on rama-shell."""
from __future__ import annotations

import sys
from pathlib import Path

from PySide6.QtCore import Qt, Signal
from PySide6.QtWidgets import (
    QFileDialog, QHBoxLayout, QInputDialog, QLabel, QListWidget,
    QListWidgetItem, QMenu, QPlainTextEdit, QPushButton, QVBoxLayout, QWidget,
)

from rama_shell2 import AppShell, make_shell

TXT_FILTER = "Text files (*.txt);;All files (*)"


class EditorPage(QWidget):
    """Plain-text editor: open/save .txt, dirty tracking."""

    def __init__(self, shell: "TextEditorShell"):
        super().__init__()
        self.shell = shell
        layout = QVBoxLayout(self)
        layout.setContentsMargins(12, 12, 12, 12)
        layout.setSpacing(8)

        bar = QHBoxLayout()
        self.path_label = QLabel("No file open")
        self.path_label.setObjectName("muted")
        open_btn = QPushButton("Open…")
        open_btn.clicked.connect(self.open_dialog)
        save_btn = QPushButton("Save")
        save_btn.clicked.connect(self.save)
        save_as_btn = QPushButton("Save As…")
        save_as_btn.clicked.connect(self.save_as_dialog)
        for b in (open_btn, save_btn, save_as_btn):
            bar.addWidget(b)
        bar.addStretch(1)
        bar.addWidget(self.path_label)
        layout.addLayout(bar)

        self.editor = QPlainTextEdit()
        self.editor.setPlaceholderText("Open a .txt file, or pick one from the drawer →")
        self.editor.setLineWrapMode(QPlainTextEdit.LineWrapMode.WidgetWidth)
        layout.addWidget(self.editor, 1)

        self._path: Path | None = None
        self._dirty = False
        self.editor.textChanged.connect(lambda: setattr(self, "_dirty", True))

    # -- file ops -------------------------------------------------------------
    def open_file(self, path: Path) -> None:
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            self.path_label.setText(f"Error: {exc}")
            return
        self._path = path
        self.editor.setPlainText(text)
        self._dirty = False
        self.path_label.setText(str(path))
        self.shell.refresh_drawer()

    def open_dialog(self) -> None:
        path, _ = QFileDialog.getOpenFileName(self, "Open text file", "", TXT_FILTER)
        if path:
            self.open_file(Path(path))

    def save(self) -> bool:
        if self._path is None:
            return self.save_as_dialog()
        try:
            self._path.write_text(self.editor.toPlainText(), encoding="utf-8")
        except OSError as exc:
            self.path_label.setText(f"Save failed: {exc}")
            return False
        self._dirty = False
        return True

    def current_folder(self) -> Path | None:
        dw = getattr(self.shell, "drawer_widget", None)
        return dw._folder if dw else None

    def save_as_dialog(self) -> bool:
        folder = self.current_folder()
        default = str(folder / "untitled.txt") if folder else ""
        path, _ = QFileDialog.getSaveFileName(self, "Save text file", default, TXT_FILTER)
        if not path:
            return False
        self._path = Path(path)
        self.path_label.setText(str(self._path))
        return self.save()

    def save_into_folder(self, name: str) -> Path | None:
        """Create+open a new .txt inside the drawer folder (VSCode-style)."""
        folder = self.current_folder()
        if folder is None:
            return None
        path = folder / name
        n = 1
        while path.exists():
            n += 1
            path = folder / f"{Path(name).stem}-{n}.txt"
        try:
            path.write_text("", encoding="utf-8")
        except OSError:
            return None
        self.open_file(path)
        return path


class FilesDrawer(QWidget):
    """Drawer body: lists every entry in the opened folder; .txt files open on click."""

    def __init__(self, shell: "TextEditorShell"):
        super().__init__()
        self.shell = shell
        self._folder: Path | None = None
        layout = QVBoxLayout(self)
        layout.setContentsMargins(8, 8, 8, 8)
        layout.setSpacing(6)

        self.folder_label = QLabel("No folder open")
        self.folder_label.setObjectName("muted")
        self.folder_label.setWordWrap(True)
        layout.addWidget(self.folder_label)

        pick = QPushButton("Open folder…")
        pick.clicked.connect(self.pick_folder)
        layout.addWidget(pick)

        self.list = QListWidget()
        self.list.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.list.customContextMenuRequested.connect(self._ctx_menu)
        self.list.itemDoubleClicked.connect(self._open_item)
        self.list.itemClicked.connect(self._open_item)
        layout.addWidget(self.list, 1)

    def pick_folder(self) -> None:
        folder = QFileDialog.getExistingDirectory(self, "Open folder", "")
        if folder:
            self.set_folder(Path(folder))

    def set_folder(self, folder: Path) -> None:
        self._folder = folder
        self.folder_label.setText(str(folder))
        self.refresh()

    def refresh(self) -> None:
        self.list.clear()
        if not self._folder or not self._folder.is_dir():
            return
        try:
            entries = sorted(self._folder.iterdir(), key=lambda p: (p.is_file(), p.name.casefold()))
        except OSError:
            return
        for entry in entries:
            if entry.name.startswith("."):
                continue
            mark = "📄 " if entry.is_file() else "📁 "
            item = QListWidgetItem(f"{mark}{entry.name}")
            item.setData(Qt.ItemDataRole.UserRole, entry)
            if entry.is_file() and entry.suffix.casefold() == ".txt":
                item.setToolTip("Double-click to open")
            self.list.addItem(item)

    def _open_item(self, item: QListWidgetItem) -> None:
        path = item.data(Qt.ItemDataRole.UserRole)
        if isinstance(path, Path) and path.is_file() and path.suffix.casefold() == ".txt":
            page = self.shell._pages.get("editor")
            if page:
                page[0].open_file(path)

    def _ctx_menu(self, pos) -> None:
        if not self._folder:
            return
        menu = QMenu(self)
        new_file = menu.addAction("New File (.txt)")
        new_folder = menu.addAction("New Folder")
        chosen = menu.exec(self.list.viewport().mapToGlobal(pos))
        if chosen == new_file:
            name, ok = QInputDialog.getText(self, "New file", "File name:", text="untitled.txt")
            if ok and name.strip():
                if not name.casefold().endswith(".txt"):
                    name += ".txt"
                page = self.shell._pages.get("editor")
                if page:
                    page[0].save_into_folder(name.strip())
                self.refresh()
        elif chosen == new_folder:
            name, ok = QInputDialog.getText(self, "New folder", "Folder name:")
            if ok and name.strip():
                try:
                    (self._folder / name.strip()).mkdir(exist_ok=False)
                except OSError:
                    pass
                self.refresh()


class TextEditorShell(AppShell):
    app_name = "Rama Text Editor"
    org = "Rama"

    def setup(self) -> None:
        self.editor_page: EditorPage | None = None
        self.drawer_widget: FilesDrawer | None = None

    def build_main_page(self) -> QWidget:
        self.editor_page = EditorPage(self)
        return self.editor_page

    def build_drawer_body(self) -> QWidget:
        self.drawer_widget = FilesDrawer(self)
        return self.drawer_widget

    def refresh_drawer(self) -> None:
        if self.drawer_widget:
            self.drawer_widget.refresh()

    def on_ready(self) -> None:
        pass


def main(argv: list[str] | None = None) -> int:
    from PySide6.QtWidgets import QApplication
    argv = list(sys.argv if argv is None else argv)
    shell = make_shell(TextEditorShell, argv=argv)
    shell.show()
    return QApplication.instance().exec()


if __name__ == "__main__":
    raise SystemExit(main())
