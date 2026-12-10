## Context

The main process assumes one main window. `electron/main.ts` keeps `mainWindow` and its flags (`rendererReady`, `pendingOpenPaths`, `closePending`, `forceQuit`, `pendingQuit`, the bounds timer) as module singletons, and about 68 places read them:

- the IPC sender check (`isTrustedSender`);
- dialog parenting;
- file-open routing (`openDocument`, `second-instance`, `open-file`, argv);
- the close and quit guard;
- theme and fullscreen updates;
- updater pushes;
- the document watcher;
- the plus menu.

The renderer keeps all state for one window in `src/App.tsx`:

- **Session.** The startup effect restores the single flat `settings.session` and also every draft not listed in it. Each change rewrites `settings.session` whole.
- **Global layout keys.** `viewMode`, `outlineVisible`, `windowBounds` and `windowMaximized` are global settings that every window would overwrite.

Some per-document state already works across windows:

- **File grants.** Global and never revoked, so a document can move to another window without re-authorization.
- **Document streaming.** Per request, through a `MessagePort`.
- **Watcher baselines and drafts.** Keyed by path or draft id. The catch is that a draft id retired by `removeDraft` can never be written again. A handoff must therefore not go through the normal tab-close path.

There is no tab drag code today. The root `.app` element's `onDragEnter` reacts to any HTML5 drag, so an HTML5 tab drag would show the file-drop overlay.

Fork rule: change upstream files as little as possible. New code goes in `plus*` files, and every hook into upstream files is listed in FORK.md.

## Goals / Non-Goals

**Goals:**

- Several main windows, each a full Moji+ workspace.
- Tear a tab off into a new window and drop it into another window's tab bar, keeping unsaved edits and the recovery draft.
- Menu commands that do the same without dragging.
- Restore every window on launch.
- Keep the quit guard and the draft guarantees intact across windows.

**Non-Goals:**

- Carrying undo history, selection and search state across windows. The document arrives with its content and reading position, and its undo history starts fresh.
- Reordering tabs by drag inside the tab bar. The drag controller makes this easy to add later.
- The same file open in two windows at once.
- An in-window split of two documents (issue #7 part 1).
- Drag position tracking on Linux Wayland, where windows cannot know their screen position. Menus cover that case.

## Decisions

### A window registry in a fork file

`electron/plusWindows.ts` owns a `Map<webContentsId, MainWindowRecord>`. Each record holds:

- `win`;
- `rendererReady`;
- `pendingOpenPaths`;
- `closePending`;
- `watchedPaths`;
- `session` (its `PlusWindowSession`, including layout);
- `adoptReady`, `allowClose`, `menu`, `tabBar`;
- the bounds timer.

The open paths of a window are its `watchedPaths`, which the renderer already reports through `watchDocuments`.

App-level state stays at module level in `main.ts`: `quitting`, `forceQuit` and the export lock.

Lookups:

- `recordForSender(event)` serves IPC handlers.
- `focusedRecord()` returns the focused main window, falling back to the most recently focused one. It serves file-open routing and menu actions that arrive without a sender.

`createWindow` becomes `createMainWindow(init)`. It no longer resets app-level flags. A new window opening during a quit must not re-arm or cancel the quit (today it resets `forceQuit`/`pendingQuit`).

`main.ts` keeps its structure. Each `mainWindow` reference becomes one of these lookups, which keeps the diff to one-line hooks. Alternative considered: move window code wholesale into the fork file. That makes every upstream sync of `main.ts` a large conflict, so it was rejected.

### A file lives in one window

Main keeps the union of every window's `openPaths`. When a path is opened (dialog, drop, CLI, `open-file`, recent files) and another window already has it, main focuses that window and does not read the file again: the `readPathStream` handler answers the reading window with `plus:open-elsewhere`, which preload turns into a cancelled read, and the owner window is revealed. Nothing is read twice. This also means watcher baselines and drafts always have one owner. That removes the two-writers problem the inventory found (shared baseline hiding conflicts, draft ping-pong).

The renderer's own path de-dupe stays as it is.

### The handoff protocol

A handoff moves a document from a source window to a target. The target is a new window or an existing one.

1. The source materializes the document if it is active, flushes its pending draft edits and in-flight draft saves, and builds a `PlusDocumentTransfer`. The transfer carries:
   - `path`, `title`, `content`, `savedContent`, `dirty`;
   - `draftId`, `draftSavedContent`;
   - `readOnly`, `sizeProfile`, `externalChange`;
   - `scrollLine`.

   This is the existing `DocumentInput` plus `externalChange`.
2. Before that, the source asks main for the target with `plus:prepareWindow` (`{ kind: 'new', screenX?, screenY? }` or `{ kind: 'window', id }`). Main creates or looks up the window and answers once its renderer has registered its adopt listener (`adoptReady`).
3. The source invokes `plus:handoff` with `{ transfer, targetId }`. Main checks the sender and the transfer, delivers `plus:adopt` to the target and waits for `plus:adoptDone`, which comes after `addDocuments` has run. The wait times out after 30 s, and a target that closes fails it at once.
4. On success, main moves the session entry from the source record to the target record and the invoke resolves `{ ok: true }`.
5. The source removes the tab through `releaseDocument`, which drops it without calling `removeDocumentDraft` and without asking about unsaved changes.
6. On failure the invoke resolves `{ ok: false }` and the source keeps the tab. Nothing is lost, because the source removes only after the ack.

If the source window has no tabs left after the handoff, it closes (`plus:closeEmptyWindow`). This is the browser behaviour for dragging the last tab into another window.

The content crosses IPC as a string. The handoff is a one-off copy, and drafts are already bounded by storage, so documents of tens of MB are acceptable.

### Tab drag with pointer events, resolved by main

HTML5 drag-and-drop is ruled out for two reasons. It would trigger the file-drop overlay, and it gives no reliable screen coordinates outside the window.

Instead, `src/lib/plusWindows.ts` runs the drag:

1. A pointer-down hook on each tab in `DocumentTabs.tsx` starts it, followed by `setPointerCapture`.
2. Below a 6 px threshold it stays a click.
3. While the pointer is inside the source window's tab bar, the drag is a no-op. This is where reorder will go later.
4. Once the pointer leaves the window by more than 24 px, the tab shows as "torn" and the renderer streams throttled `plus:tabDragMove { screenX, screenY }` to main.
5. Main hit-tests the other main windows. Each renderer reports its tab-bar rectangle in window coordinates through `plus:tabBarRect` whenever it changes. When the pointer is over a target, main tells that window to show a drop indicator (`plus:dropHint`).
6. On pointer-up the renderer sends `plus:tabDragEnd`. Main picks the outcome:
   - over another window's tab bar: hand off to that window;
   - outside every main window: hand off to a new window positioned so the tab bar sits under the pointer;
   - otherwise: cancel.
7. Escape cancels.

Dragging the only tab of a window outside it does not create a window. The browser equivalent is moving the window, and our window already moves from its toolbar. Dropping it on another window merges it and closes the source.

On Wayland (`process.platform === 'linux'` with `XDG_SESSION_TYPE=wayland` or the Ozone Wayland backend), window positions are unknown. Main reports `canHitTestWindows: false`, and the renderer then treats a drag that leaves the window as "new window" only. Merging goes through the menu.

### Session: main is the single writer

As built, the upstream `settings.session` keeps its v1 shape and a new key holds the windows. This leaves the restore and write code in `App.tsx` untouched and lets a downgrade still reopen something.

`settings.windowSessions` is a list of `PlusWindowSession` (`electron/plusWindowTypes.ts`), in window creation order. Each one holds:

- `documents: SessionEntry[]`;
- `activeIndex`;
- `bounds?`;
- `maximized?`;
- `viewMode?`;
- `outlineVisible?`;
- `focused?` (at most one window).

`sanitizeWindowSessions` (`electron/plusSession.ts`) reuses `sanitizeSession` per window and caps the list at 32. When `windowSessions` is missing, `savedWindowSessions` wraps the old flat `session` as one window, using the global `windowBounds`/`windowMaximized`/`viewMode`/`outlineVisible`.

Main answers per window instead of adding a new channel:

- `getSettings` returns, for each main window, the settings with `session`, `viewMode` and `outlineVisible` taken from that window's record (`settingsForWindow`). The Settings window gets the global settings without `windowSessions`.
- `getDrafts` returns only the drafts listed in the window's own session. The first restored window also gets the drafts not listed in any window, which keeps "no draft is ever lost" without duplicating them.
- `setSettings` from a main window folds `session`, `viewMode` and `outlineVisible` into the window's record and drops `session` from the patch. Main then writes `windowSessions` and mirrors the focused window into `session`. A layout-only patch is not broadcast, so windows in different modes do not overwrite each other.

When a window closes outside a quit, its entry leaves the list. During a quit (`forceQuit`), writes stop, so windows closing one by one do not erase each other. The last window's entry is written from its `close` event, while it still exists.

Startup creates one window per restorable entry, with its bounds and maximized state. An entry is restorable if it lists a draft, or a path while `reopenFiles` is on. If none is left, one empty window opens, as today. The focused entry is shown last and takes the files passed on the command line.

The rule "never write the session before restoring it" stays per window, because each renderer runs the upstream restore against its own answers. A crashed renderer that reloads gets its own last entry.

`windowBounds`, `windowMaximized`, `viewMode` and `outlineVisible` remain global settings. They now mean "the last values used", and new empty windows start from them.

Draft ids carry the window id: the renderer reads `?w=<id>` from its URL and `newDocumentId` returns `doc-w<id>-<ms>-<seq>`, which still matches `/^draft-[a-zA-Z0-9-]+$/` once prefixed.

### Closing a window vs quitting

These are three separate cases.

- **Quit** (Cmd+Q, Dock, `before-quit`, the last window on Windows/Linux):
  1. Main sets `quitting` and asks each window in turn, starting with the focused one, through the existing `requestClose` → `confirmClose` exchange in its quit context.
  2. With autosave on, nothing is asked and drafts are trusted, as today.
  3. A cancel anywhere stops the quit, and the windows already asked stay open.
  4. When every window agrees, main sets `forceQuit` and calls `app.quit()`.
- **Close one window while others remain.** The window's documents count as closed tabs: the renderer uses its tab-close context, so unsaved work is asked about and drafts of discarded documents are removed. Otherwise the drafts would pop up in another window at the next launch.
- **Close the last window** on macOS (app keeps running). The quit context is kept, so drafts are trusted and the session keeps that window for the next activation. This is today's behaviour.

`closeSettingsWindow` runs only when the last main window closes. `activate` counts main windows from the registry, not `getAllWindows()`, which includes the Settings and export windows.

### Menus follow the focused window

The plus menu model is built in each renderer from that window's state (dirty, document count, recent files). The renderer sends `setMenu` on focus as well as on change. Main applies the model from the focused window and routes clicks to the window that sent it.

On Windows and Linux the ☰ popup is already opened by the window that shows it.

New items:

- File: **New Document** (Mod+T).
- Window: **New Window** (Mod+N), **Move Tab to New Window**, **Move Tab to Window ▸** (one entry per other window, by its active document title), **Merge All Windows**. On macOS the role-based window list stays.
- Tab context menu: **Move to New Window**, **Move to Window ▸**.

**Merge All Windows** hands every tab from the other windows to the focused window, in window order, and closes the emptied windows.

The Mod+N/Mod+T swap is a habit change for existing users. It is listed in the changelog.

### Smaller per-window adjustments

- **IPC trust.** `isTrustedSender` accepts any registered main window.
- **Dialogs.** Message boxes, context menus, `setWindowDocument`, the open dialog and the save-as dialog are parented to the sender's window.
- **Broadcasts.** `nativeTheme` updates, accent colour and updater state go to every main window. `sendFullscreen` goes per window.
- **Edit context menu.** `installEditContextMenu` is called for each new window.
- **Watcher.** `watchDocuments` sets the sender's `watchedPaths`, and the watcher watches their union. Events go to the window whose `openPaths` holds the path. Closing a window drops only its paths. `documentWatcher.close()` runs only at quit.
- **Open-many sessions.** A closing window clears only its own entries, and `cancelOpenMany` checks the sender.
- **Export.** One export at a time across the app, as today. `cancelExport` only cancels an export started by the same sender.
- **Draft ids.** Each renderer reads its window id from the URL (`?w=<id>`) and adds it to `newDocumentId`. Ids become `draft-doc-w<id>-<ms>-<seq>`, which still matches `/^draft-[a-zA-Z0-9-]+$/`, and two windows can never mint the same id.

## Risks / Trade-offs

- **Many one-line hooks in `main.ts` and `App.tsx` make upstream syncs harder.** Window logic sits in `electron/plusWindows.ts`, `electron/plusSession.ts` and `src/lib/plusWindows.ts`, and every hook is listed in FORK.md "Ganchos no upstream".
- **A handoff that fails half-way could lose or duplicate a document.** The source removes only after the target acks, and main moves path ownership in the same step. The worst case is a failed handoff that leaves the tab where it was.
- **Pointer capture outside the window is not guaranteed on every platform and window manager.** The feature is checked on macOS, Windows, X11 and Wayland. If capture is lost the drag cancels, and the menu commands remain.
- **Users lose undo history when moving a tab.** Accepted for now (non-goal). CodeMirror can serialize the history (`EditorState.toJSON` with `historyField`) if it is wanted later.
- **The Mod+N change breaks muscle memory.** It is announced in the changelog and in the menu labels. Mod+T matches browsers and Safari-style tabs.
- **Session migration bugs could lose the open tabs on upgrade.** The old format is read and is not deleted before the first v2 write. The project has no test suite, so the task list checks `sanitizeSession` against both formats with a throwaway script and an upgrade from a 1.5.2 settings file.
