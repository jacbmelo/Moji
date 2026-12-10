## Why

Moji+ shows one document at a time in a single window. Users who compare or cross-reference documents have to keep switching tabs (issue #7, also upstream #44). Browsers solve this with tabs that can be torn off into their own window and dropped back into another. Two windows placed side by side also cover the "two documents side by side" request from the same issue, so a separate in-window compare view is not planned.

## What Changes

- The app supports several main windows, each with its own tabs, active tab, view mode, outline and window bounds.
- Dragging a tab out of its window opens it in a new window at the drop point. Dropping a tab on another window's tab bar moves it into that window. Unsaved edits and recovery drafts travel with the document.
- New menu commands, which also work where window positions are unknown (Linux on Wayland): **New Window**, **Move Tab to New Window**, **Move Tab to Window ▸** and **Merge All Windows**. The tab context menu offers the tab-level ones.
- **BREAKING (shortcut):** Cmd/Ctrl+N opens a new window, and New Document moves to Cmd/Ctrl+T, as in browsers.
- A file is open in at most one window. Opening a file that is already open in another window brings that window and tab forward.
- The session stores every window with its tabs, active tab, bounds, maximized state, view mode and outline. The next launch recreates all of them. Sessions saved by earlier versions are read as a single window.
- Quitting asks about unsaved work in every window before the app exits. Closing one window while others stay open treats its documents like closed tabs.

## Capabilities

### New Capabilities

None. Window management belongs to `app-shell`.

### Modified Capabilities

- `app-shell`: multiple main windows; detaching and reattaching tabs; window menu commands; files open in one window only; layout restored per window; the quit guard covers every window and closing a window is distinct from quitting.
- `markdown-editing`: reopening files restores each window's tabs in their own window.

## Impact

- `electron/main.ts`: the `mainWindow` singleton becomes a registry of main windows (new fork file `electron/plusWindows.ts`). This affects IPC sender trust, dialog parenting, file-open routing, the close and quit guard, theme and fullscreen updates, updater broadcasts, the document watcher and the application menu.
- `electron/documentWatcher.ts` usage: one watch set per window, with events routed to the window holding the path.
- `electron/shared.ts`, `electron/ipcInput.ts`, `electron/settings.ts`: new session shape with migration from the flat format; new `plus:*` IPC channels for window init, handoff, drag and session.
- `src/App.tsx`: startup restore and session writes go through the window's own session; New Document shortcut; hooks for adopting and handing over documents. Most new renderer code lives in `plus*` files (`usePlusWindows`, a tab drag controller).
- `src/components/DocumentTabs.tsx`: a pointer-down hook on tabs to start a drag.
- `src/lib/plusMenu.ts`, tab context menu, locales overlay in `src/locales/brand/`.
- Docs: README (windows, shortcuts), `.ai-framework/FORK.md` (new hooks, behaviour), `RULES.md` line 20 is already out of date on drag-drop and is corrected through FORK.md.
- No new dependencies. No change to file access rules, export, or the app version.
