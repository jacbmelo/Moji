## 1. Window registry (main)

- [x] 1.1 Create `electron/plusWindows.ts` with `MainWindowRecord`, the registry, `recordForSender`, `focusedRecord` (with last-focused fallback) and `mainWindowRecords`
- [x] 1.2 Turn `createWindow` into `createMainWindow(options)`: register the record, copy the secure `webPreferences`, call `installEditContextMenu` per window, and stop resetting app-level quit flags
- [x] 1.3 Replace each `mainWindow` use in `electron/main.ts` with the sender's window, the focused window or a loop over all windows. This covers dialogs, `setWindowDocument`, context menus, fullscreen, `nativeTheme` updates, updater state and the benchmark
- [x] 1.4 Make `isTrustedSender` accept any registered main window
- [x] 1.5 Count only main windows in `activate`, and close the Settings window only with the last main window
- [x] 1.6 Keep window bounds, maximized state and the bounds timer per record, and also store them as the global "last used" values

## 2. File ownership and routing

- [x] 2.1 Use each window's `watchedPaths` (reported through `watchDocuments`) as its open paths, and add `ownerOfPath`
- [x] 2.2 Route `openDocument` (dialog, drop, recent files, `second-instance`, `open-file`, argv) to the owner window or the focused one, queuing until its renderer is ready; redirect an in-app read of a file open elsewhere (`plus:open-elsewhere`) and reveal its owner
- [x] 2.3 Give `DocumentWatcher` the union of all windows' `watchedPaths`, send events only to the owner window, and on window close drop only that window's paths
- [x] 2.4 Scope open-many sessions and `cancelOpenMany` to the sender, and only let the export's sender cancel it

## 3. Per-window session

- [x] 3.1 Add `PlusWindowSession` (`electron/plusWindowTypes.ts`) and `settings.windowSessions` to `electron/shared.ts`
- [x] 3.2 Add `sanitizeWindowSessions` and `savedWindowSessions` (`electron/plusSession.ts`): the v1 flat session becomes one window with the global layout keys
- [x] 3.3 Answer `getSettings` and `getDrafts` per window, fold `session`/`viewMode`/`outlineVisible` from `setSettings` into the record, write `windowSessions` and mirror the focused window into `session`
- [x] 3.4 Remove a closed window's entry outside a quit, and stop writing once a quit starts
- [x] 3.5 At startup, create one window per restorable entry with its bounds and maximized state. Skip windows with nothing to restore, open one empty window if none remain, and show the focused one last
- [x] 3.6 Give orphan drafts only to the first window, and don't broadcast layout-only patches so windows keep their own mode
- [x] 3.7 Add the window id to `newDocumentId` so draft ids are unique across windows
- [x] 3.8 Check save and restore of two windows, and closing one, in the running app

## 4. Handoff

- [x] 4.1 Define `PlusDocumentTransfer` and validate it in `sanitizeTransfer`: types, sizes, draft id format, and a supported path
- [x] 4.2 Source side (`src/lib/plusWindows.ts` + adapter in `App.tsx`): materialize the active document, flush pending draft edits, build the transfer
- [x] 4.3 Main: `prepareWindow` creates or looks up the target and waits for its adopt listener; `handoff` delivers `plus:adopt`, waits for `adoptDone` (30 s timeout, fails if the target closes) and moves the session entry
- [x] 4.4 Target side: add the document through `addDocuments`, make it active, keep the draft id, then ack
- [x] 4.5 `releaseDocument` removes the tab without `removeDocumentDraft` and without asking; the window closes when its last tab leaves
- [x] 4.6 Carry `externalChange` and `scrollLine` across

## 5. Tab drag

- [x] 5.1 Add a pointer-down hook to tabs in `DocumentTabs.tsx`, keeping middle-click and context menu behaviour
- [x] 5.2 Drag controller in `src/lib/plusWindows.ts`: 6 px click threshold, pointer capture, a "torn" state once the pointer is 24 px outside the window, Escape to cancel, `plus:tabDragMove`
- [x] 5.3 Report each window's toolbar and tab-bar rectangle through `plus:tabBarRect`, so a drop on the toolbar still counts when the tab bar is hidden
- [x] 5.4 Main hit-test: `plus:dropHint` to the window under the pointer; `plus:tabDragEnd` resolves to that window, a new window at the drop point or a cancel; a single-tab drag-out does nothing
- [x] 5.5 Detect Wayland (`canHitTestWindows`). Drag-out then only creates windows
- [x] 5.6 Show the drop indicator in the target and the torn-tab feedback in the source (`plus-hig.css`)

## 6. Close and quit

- [x] 6.1 Per-record `closePending`/`allowClose`. `requestQuit` asks each window in turn, starting with the focused one. A cancel stops the quit, and `forceQuit` plus `app.quit()` only run after every window agrees
- [x] 6.2 Closing one window while others remain closes its tabs with the tab-close context (`plus:request-window-close`). The last window keeps today's quit context
- [x] 6.3 `before-quit` and the Windows/Linux last-window close go through the same multi-window quit

## 7. Menus and shortcuts

- [x] 7.1 Add New Window (Mod+N), Move Tab to New Window, Move Tab to Window ▸ and Merge All Windows to `src/lib/plusMenu.ts`, and move New Document to Mod+T, in the key handler in `App.tsx` and in the menu
- [x] 7.2 Apply the focused window's menu model on focus and route clicks to that window
- [x] 7.3 Add Move to New Window and Move to Window ▸ to the tab context menu
- [x] 7.4 Merge All Windows as successive handoffs into the focused window, keeping the order
- [x] 7.5 Labels in every overlay in `src/locales/brand/`, and the shortcut list in Settings

## 8. Documentation and verification

- [x] 8.1 Update the README (windows, shortcuts) and the CHANGELOG (Added, plus the Mod+N/Mod+T change under Changed)
- [x] 8.2 Update `.ai-framework/FORK.md`: behaviour, new hooks, and the RULES.md drag-drop note
- [x] 8.3 Run `npm run verify`
- [x] 8.4 Automated checks on macOS (CDP harness): move to new window and back, file open elsewhere, Merge All, session of two windows with a dirty document, close one window, simulated drag out, drop on another window, Escape
- [x] 8.5 Check by hand on macOS: real drag with the trackpad, quit with two windows with unsaved work (cancel in the second), close a window with unsaved work, recovery after a forced kill, upgrade from a 1.5.2 session
- [ ] 8.6 Repeat the drag checks on Windows and on Linux (X11 and Wayland), and confirm the Wayland fallback (deferred: not checked before merge; issues will be reported and fixed later)
