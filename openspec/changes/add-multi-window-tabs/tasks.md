## 1. Window registry (main)

- [ ] 1.1 Create `electron/plusWindows.ts` with `MainWindowRecord`, the registry, `windowForSender`, `focusedMainWindow` (with last-focused fallback) and `allMainWindows`
- [ ] 1.2 Turn `createWindow` into `createMainWindow(init)`: register the record, copy the secure `webPreferences`, call `installEditContextMenu` per window, and stop resetting app-level quit flags
- [ ] 1.3 Replace each `mainWindow` use in `electron/main.ts` with the sender's window, the focused window or a loop over all windows. This covers dialogs, `setWindowDocument`, context menus, fullscreen, `nativeTheme` updates, updater state and the benchmark
- [ ] 1.4 Make `isTrustedSender` accept any registered main window
- [ ] 1.5 Count only main windows in `activate`, and close the Settings window only with the last main window
- [ ] 1.6 Keep window bounds, maximized state and the bounds timer per record, and also store them as the global "last used" values

## 2. File ownership and routing

- [ ] 2.1 Add `plus:windowDocuments` so each renderer reports its open paths and draft ids, and keep the per-window `openPaths` in the registry
- [ ] 2.2 Route `openDocument` (dialog, drop, recent files, `second-instance`, `open-file`, argv) through a check: if another window owns the path, focus it and send `plus:activateDocument`; otherwise send to the focused window, queuing until its renderer is ready
- [ ] 2.3 Give `DocumentWatcher` the union of all windows' `watchedPaths`, send events only to the owner window, and on window close drop only that window's paths
- [ ] 2.4 Scope open-many sessions and `cancelOpenMany` to the sender, and only let the export's sender cancel it

## 3. Session v2

- [ ] 3.1 Add `SessionWindow` and the v2 `SessionState` to `electron/shared.ts`
- [ ] 3.2 Make `sanitizeSession` accept v1 (wrap it as one window using the global layout keys) and v2
- [ ] 3.3 Add `plus:windowSession`: renderers send their own entry, and main merges the entries in creation order, tracks `focusedIndex` and writes `settings.session`
- [ ] 3.4 Remove a closed window's entry outside a quit, and freeze the entries once a quit starts
- [ ] 3.5 At startup, create one window per restorable `SessionWindow` with its bounds and maximized state. Skip windows with nothing to restore, open one empty window if none remain, and focus `focusedIndex` last
- [ ] 3.6 Add `plus:windowInit`, which returns `restore` (with `adoptOrphanDrafts` only for the first window), `adopt` or `empty` and the draft-id salt. A reloaded renderer gets its own last entry
- [ ] 3.7 Hook `App.tsx` so the startup restore reads the window init instead of `settings.session`, adopts orphan drafts only when told to, and writes its session through `plus:windowSession` (keeping "never write before restore" per window)
- [ ] 3.8 Make `usePlusSettingsSync` ignore broadcast `viewMode` and `outlineVisible`, which become per window
- [ ] 3.9 Add the window salt to `newDocumentId` so draft ids are unique across windows
- [ ] 3.10 Check `sanitizeSession` with a throwaway script (v1 flat, v2, malformed), and upgrade a real 1.5.2 settings file

## 4. Handoff

- [ ] 4.1 Define `PlusDocumentTransfer` and validate it in `ipcInput.ts`: types, sizes, draft id format, and a path that is already granted
- [ ] 4.2 Source side (`src/lib/usePlusWindows.ts`): materialize the active document, flush pending draft edits and in-flight saves, build the transfer and send `plus:handoff`
- [ ] 4.3 Main: create or look up the target, deliver `plus:adopt` when its renderer is ready, wait for the ack, move path ownership, then send `plus:handoffDone`. Otherwise send `plus:handoffFailed`
- [ ] 4.4 Target side: add the document through `addDocuments`, make it active, take over the draft id and watch, then ack
- [ ] 4.5 Add a `detachDocument` path in the source that removes the tab without `removeDocumentDraft` and without asking, and that closes the window when its last tab leaves
- [ ] 4.6 Carry `externalChange` and `scrollLine` across, and check that a pending external change still raises the dialog in the target

## 5. Tab drag

- [ ] 5.1 Add a pointer-down hook to tabs in `DocumentTabs.tsx` (and update its memo comparator), and keep middle-click and context menu behaviour
- [ ] 5.2 Write `src/lib/plusTabDrag.ts`: 6 px click threshold, pointer capture, a "torn" state once the pointer is 24 px outside the window, Escape to cancel, and throttled `plus:tabDragMove`
- [ ] 5.3 Report each window's tab-bar rectangle through `plus:tabBarRect`, including when the tab bar is hidden (single document, `alwaysShowTabs` off), so a drop on the toolbar area still counts
- [ ] 5.4 Main hit-test: send `plus:dropHint` to the window under the pointer, resolve `plus:tabDragEnd` into a handoff to that window, a new window at the drop point or a cancel, and ignore a single-tab drag-out
- [ ] 5.5 Detect Wayland and report `canHitTestWindows: false`. Drag-out then only creates windows
- [ ] 5.6 Show the drop indicator in the target tab bar and the torn-tab feedback in the source, keeping `PlusTabsPill` correct after the drop

## 6. Close and quit

- [ ] 6.1 Move `closePending` into the record. `requestQuit` sets `quitting` and asks each window in turn, starting with the focused one. A cancel stops the quit, and `forceQuit` plus `app.quit()` only run after every window agrees
- [ ] 6.2 Closing one window while others remain uses the renderer's tab-close context: ask about unsaved work and remove the drafts of discarded documents. The last window keeps today's quit context
- [ ] 6.3 Make `before-quit` and the Windows/Linux last-window close go through the same multi-window quit

## 7. Menus and shortcuts

- [ ] 7.1 Add New Window (Mod+N), Move Tab to New Window, Move Tab to Window ▸ and Merge All Windows to `src/lib/plusMenu.ts`, and move New Document to Mod+T, both in the key handler in `App.tsx` and in the menu
- [ ] 7.2 Apply the focused window's menu model on focus and route clicks to that window
- [ ] 7.3 Add Move to New Window and Move to Window ▸ to the tab context menu
- [ ] 7.4 Implement Merge All Windows as successive handoffs into the focused window, keeping the order
- [ ] 7.5 Add the labels to every overlay in `src/locales/brand/`, and update shortcut hints shown in the UI (Welcome, Settings shortcuts list) if they mention New Document

## 8. Documentation and verification

- [ ] 8.1 Update the README (windows, shortcuts) and the CHANGELOG (Added, plus the Mod+N/Mod+T change under Changed)
- [ ] 8.2 Update `.ai-framework/FORK.md`: describe the behaviour, list the new hooks in `main.ts`, `App.tsx`, `DocumentTabs.tsx`, `shared.ts`, `preload.ts` and `plusSettings.ts`, and note that RULES.md line 20 is out of date on drag-drop
- [ ] 8.3 Run `npm run verify`
- [ ] 8.4 Check by hand on macOS: drag out, drop into another window, last tab, Escape, menus, Merge All, unsaved and untitled documents moved and then recovered after a forced kill, quit with two windows with unsaved work (cancel in the second), close one window vs the last, relaunch restores windows and focus, upgrade from a 1.5.2 session
- [ ] 8.5 Repeat the drag checks on Windows and on Linux (X11 and Wayland), and confirm the Wayland fallback
