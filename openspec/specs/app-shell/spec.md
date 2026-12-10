# app-shell Specification

## Purpose
TBD - created by archiving change add-markdown-viewer-editor. Update Purpose after archive.
## Requirements
### Requirement: Cross-platform desktop application
The system SHALL run as a desktop application on Windows, Linux, and macOS, built with Electron and a React renderer, packaged into installable artifacts for each platform.

#### Scenario: Launch on Windows
- **WHEN** a user runs the installed application on Windows
- **THEN** the application window opens showing the empty/welcome state without errors

#### Scenario: Launch on Linux
- **WHEN** a user runs the packaged application (AppImage or deb) on Linux
- **THEN** the application window opens showing the empty/welcome state without errors

#### Scenario: Launch on macOS
- **WHEN** a user runs the packaged application (universal DMG or ZIP) on Apple Silicon or Intel macOS
- **THEN** the application window opens showing the empty/welcome state without errors

### Requirement: Open Markdown file by clicking it
The system SHALL register a file association for `.md` and `.markdown` files so that opening such a file from the OS file manager launches the application with that file loaded and rendered.

#### Scenario: Double-click a Markdown file
- **WHEN** the user double-clicks a `.md` file in the OS file manager and the app is set as the handler
- **THEN** the application launches (or focuses if already running) and displays the rendered preview of that file

#### Scenario: Open file passed as CLI argument
- **WHEN** the application is started with a file path argument (e.g. `app document.md`)
- **THEN** the application loads and renders that file on startup

### Requirement: Open Markdown file within the app
The system SHALL let users open a Markdown file from inside the app via a file dialog and via drag-and-drop onto the window.

#### Scenario: Open via file dialog
- **WHEN** the user chooses "Open" from the menu and selects a `.md` file
- **THEN** the file content is loaded and the rendered preview is displayed

#### Scenario: Drag and drop a file
- **WHEN** the user drags a `.md` file onto the application window
- **THEN** the file is loaded and its rendered preview is displayed

#### Scenario: Reject unsupported file
- **WHEN** the user attempts to open a file whose extension is not `.md` or `.markdown`
- **THEN** the application shows a non-blocking notice and does not replace the current document

### Requirement: Native application menu
The system SHALL install a native application menu on macOS exposing the standard system roles, because macOS dispatches clipboard and window shortcuts through the application menu. The system SHALL NOT install a menu on Windows or Linux, where every action is reachable from the in-app top bar.

#### Scenario: Menu actions available
- **WHEN** the application window is focused on macOS
- **THEN** the native menu exposes the standard application, Edit, and Window roles required by the platform

#### Scenario: Clipboard shortcuts in the editor on macOS
- **WHEN** the user presses Cmd+C, Cmd+V, Cmd+X, or Cmd+A while editing a document or typing in a search field on macOS
- **THEN** the corresponding clipboard action is applied to the focused field

#### Scenario: No menu bar on Windows and Linux
- **WHEN** the application window is focused on Windows or Linux
- **THEN** no application menu bar is shown, and file, search, export, and theme actions remain available from the in-app top bar

### Requirement: Secure renderer boundary
The system SHALL isolate the renderer process from Node.js, exposing only an explicit, minimal API from the main process through a preload bridge for file and export operations.

#### Scenario: Renderer cannot access Node directly
- **WHEN** the renderer executes application code
- **THEN** `nodeIntegration` is disabled and `contextIsolation` is enabled, and file/export access occurs only through the exposed preload API

### Requirement: Renderer update access remains narrow
The system SHALL expose only typed update status and check operations through preload, and SHALL not expose Electron updater, raw IPC objects, local update download, or local update installation operations to renderer.

#### Scenario: Renderer subscribes to update state
- **WHEN** main process update state changes
- **THEN** renderer receives serializable state through dedicated preload listener without access to native event object

### Requirement: Restore the workspace layout
The system SHALL reopen with the windows and view options it had when it was last closed.

#### Scenario: Reopen in the same mode and layout
- **WHEN** the user quits with documents open in preview or editor mode, with the outline shown or hidden, with full width on or off, or with the window maximized
- **THEN** the next launch restores the documents in that mode, with the outline, full width and maximized state as they were, alongside the options already kept in settings (split view and ratio, font sizes, reading width, theme, window size)

#### Scenario: Reopen several windows
- **WHEN** the user quits with several windows open
- **THEN** the next launch recreates every window with its own tabs, active tab, position, size, maximized state, view mode and outline, and the window that was focused last is focused again

#### Scenario: Session from an earlier version
- **WHEN** the app starts with a session saved by a version without multiple windows
- **THEN** that session opens as one window, as before

#### Scenario: Reading position per document
- **WHEN** the user scrolls a document in the preview or the editor, switches to another tab and back, or quits and relaunches
- **THEN** the document opens at the same place, measured as the source line at the top of the view, so it holds across font size, width and theme changes; a document never scrolled opens at the top

#### Scenario: No documents open
- **WHEN** the user closes every tab before quitting
- **THEN** the last mode used with documents open is kept for the next restored session

### Requirement: Quitting is distinct from closing the window
The system SHALL treat quitting the application as distinct from closing a window. Every exit path SHALL pass through the unsaved-changes guard of every window before the application terminates. Closing one window while others stay open SHALL treat its documents as closed tabs.

#### Scenario: Quit with unsaved documents on macOS
- **WHEN** the user chooses Quit from the application menu or the Dock, or presses Cmd+Q, while a document has unsaved changes
- **THEN** the unsaved-changes confirmation appears, and the application terminates only after the user saves or discards

#### Scenario: Quit with several windows
- **WHEN** the user quits while several windows have unsaved documents that need confirmation
- **THEN** each of those windows asks in turn, starting with the focused one, and the application terminates only after every window agrees

#### Scenario: Cancel a quit
- **WHEN** the user cancels the unsaved-changes confirmation raised by a quit
- **THEN** the application stays open with every window, document and unsaved content intact

#### Scenario: Quit with no unsaved documents
- **WHEN** the user quits and no document has unsaved changes
- **THEN** the application process terminates rather than leaving a windowless app running

#### Scenario: Close one of several windows
- **WHEN** the user closes a window while other windows stay open, and it holds unsaved documents
- **THEN** the window asks about them as when closing tabs, the recovery drafts of discarded documents are removed, and the window leaves the saved session

#### Scenario: Close the last window on macOS
- **WHEN** the user closes the last window on macOS, leaving the app running
- **THEN** documents with recovery drafts are kept without asking, as when quitting, and reopening a window from the Dock restores them

#### Scenario: The guard survives a window being closed and reopened
- **WHEN** the user closes the window on macOS, leaving the app running, then reopens it from the Dock and makes an unsaved edit
- **THEN** closing that window raises the unsaved-changes confirmation again, rather than discarding the work silently

### Requirement: File access is limited to what the user opened
The system SHALL write only to files the user has opened or chosen through a save dialog, and SHALL load local images only from directories of documents that have been opened.

#### Scenario: Write to a file that was never opened
- **WHEN** a write is requested for a path that the user has not opened or chosen
- **THEN** the write is refused, regardless of the file's extension

#### Scenario: Image outside any opened document's directory
- **WHEN** a local image is requested from a directory where no document has been opened
- **THEN** the request is refused

### Requirement: Drafts are bounded by storage, not by a fixed length
The system SHALL persist drafts larger than ten million characters, and SHALL refuse with a clear reason rather than truncating when storage cannot hold one.

#### Scenario: Draft larger than the old character limit
- **WHEN** a draft above ten megabytes is auto-saved
- **THEN** it is stored and restored in full in the next session

#### Scenario: Draft cannot be persisted
- **WHEN** a draft exceeds the size ceiling or the disk lacks room for it
- **THEN** the user is told why, and no truncated copy is written

### Requirement: Multiple windows
The system SHALL let the user open several main windows. Each window is a full workspace with its own tabs, active tab, view mode, outline and window size. A file SHALL be open in at most one window at a time.

#### Scenario: Open a new window
- **WHEN** the user chooses New Window or presses Cmd/Ctrl+N
- **THEN** an empty window opens, with the view mode and outline last used, and the other windows keep their documents

#### Scenario: New document shortcut
- **WHEN** the user presses Cmd/Ctrl+T or chooses New Document
- **THEN** a new untitled document opens as a tab in the focused window

#### Scenario: Open a file that is already open in another window
- **WHEN** the user opens a file (dialog, drag and drop, recent files, file manager or command line) that is already open in another window
- **THEN** that window comes to the front with the file's tab active, and the file is not opened a second time

#### Scenario: Open a file from the file manager with several windows
- **WHEN** the user opens a file from the file manager or the command line while several windows are open and none holds that file
- **THEN** the file opens as a tab in the window that was focused last

### Requirement: Detach a tab into a new window
The system SHALL let the user move a tab out of its window into a new window by dragging it outside the window or by a menu command, keeping the document's content, unsaved changes, recovery draft and reading position.

#### Scenario: Drag a tab out of the window
- **WHEN** a window has two or more tabs and the user drags one of them and releases it outside every Moji+ window
- **THEN** a new window opens at the drop point with that document as its only tab, and the tab leaves the original window

#### Scenario: Move a tab from the menu
- **WHEN** the user chooses Move Tab to New Window from the Window menu or the tab's context menu
- **THEN** the document moves into a new window as above

#### Scenario: Unsaved changes travel with the document
- **WHEN** the moved document has unsaved changes or is an untitled document
- **THEN** the new window shows the same content, still marked as unsaved, and the recovery draft keeps being updated from the new window

#### Scenario: Only tab of a window
- **WHEN** the user drags the only tab of a window and releases it outside every Moji+ window
- **THEN** no new window is created and the tab stays where it was

#### Scenario: Cancel a drag
- **WHEN** the user presses Escape during a tab drag, or releases the tab inside its own window
- **THEN** nothing moves

### Requirement: Reattach a tab to another window
The system SHALL let the user move a tab into another existing window by dropping it on that window's tab bar or by a menu command, and SHALL let the user merge all windows into one.

#### Scenario: Drop a tab on another window
- **WHEN** the user drags a tab over another Moji+ window's tab bar
- **THEN** that tab bar shows where the tab will land, and releasing it there moves the document into that window as its active tab

#### Scenario: Last tab of the source window
- **WHEN** the moved tab was the only tab of its window
- **THEN** the source window closes after the tab arrives in the target window

#### Scenario: Move a tab to a window from the menu
- **WHEN** the user chooses a window under Move Tab to Window in the Window menu or the tab's context menu
- **THEN** the document moves into that window

#### Scenario: Merge all windows
- **WHEN** the user chooses Merge All Windows
- **THEN** every tab from the other windows moves into the focused window, keeping their order window by window, and the emptied windows close

#### Scenario: Window positions unavailable
- **WHEN** the system cannot read window positions (Linux on Wayland)
- **THEN** dragging a tab out of the window still opens it in a new window, and moving it into an existing window is done from the menus

#### Scenario: Move fails
- **WHEN** the target window closes or fails before the document arrives
- **THEN** the tab stays in its original window with its content and unsaved changes intact
