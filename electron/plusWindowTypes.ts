// Moji Plus: contracts for several main windows and tabs moving between them (see FORK.md and
// openspec/changes/add-multi-window-tabs). Shared by main, preload and renderer, so no Node imports.
import type { DocumentSizeProfile, ExternalChangeKind, SessionEntry, ViewMode, WindowBounds } from './shared'

/** One window of the last session, in creation order. */
export interface PlusWindowSession {
  documents: SessionEntry[]
  activeIndex: number
  bounds?: WindowBounds
  maximized?: boolean
  viewMode?: ViewMode
  outlineVisible?: boolean
  /** The window that had the focus last; focused again on the next launch. */
  focused?: boolean
}

/**
 * Everything a window needs to show a document it receives from another window. Mirrors the
 * renderer's `DocumentInput`; the content travels as text because unsaved edits exist nowhere else.
 */
export interface PlusDocumentTransfer {
  path: string | null
  title: string | null
  content: string
  /** `null`: the saved version is unknown (the file changed on disk). */
  savedContent: string | null
  dirty: boolean
  draftId: string | null
  /** The recovery draft on disk holds exactly `content`. */
  draftInSync: boolean
  readOnly: boolean
  sizeProfile?: DocumentSizeProfile
  externalChange: ExternalChangeKind | null
  scrollLine?: number
}

/** Where a document goes: a new window (optionally under a screen point) or an existing one. */
export type PlusHandoffTarget = { kind: 'new'; screenX?: number; screenY?: number } | { kind: 'window'; id: number }

export interface PlusHandoffResult {
  ok: boolean
}

/** Tab bar of a window in window coordinates (CSS pixels), or null when it is not shown. */
export interface PlusTabBarRect {
  x: number
  y: number
  width: number
  height: number
}

export interface PlusDropHint {
  /** The dragged tab is over this window's tab bar. */
  active: boolean
  /** Pointer position in window coordinates, for the insertion marker. */
  x?: number
}

/** Readable synchronously by the renderer from the window URL (`?w=<id>&hit=0|1`). */
export interface PlusWindowIdentity {
  id: number
  /** Window positions are known, so a tab can be dropped on another window. False on Wayland. */
  canHitTest: boolean
}

/** Error a read reports when the file is already open in another window, which took it over. */
export const PLUS_OPEN_ELSEWHERE = 'plus:open-elsewhere'

export const PLUS_WINDOW_IPC = {
  /** Renderer -> main: open an empty window. */
  newWindow: 'plus:new-window',
  /** Renderer -> main (invoke): open the window a document will move to and resolve with its id
   *  once it can receive it, so the document is read only when it can leave at once. */
  prepareWindow: 'plus:prepare-window',
  /** Renderer -> main (invoke): move a document to `target`; resolves once it arrived there. */
  handoff: 'plus:handoff',
  /** Main -> renderer: show this document, then answer `adoptDone`. */
  adopt: 'plus:adopt',
  /** Renderer -> main: the adopt listener is mounted. */
  adoptReady: 'plus:adopt-ready',
  /** Renderer -> main: a document from `adopt` was added (or could not be). */
  adoptDone: 'plus:adopt-done',
  /** Renderer -> main: this window gave away its last tab and should close without asking. */
  closeEmptyWindow: 'plus:close-empty-window',
  /** Renderer -> main: the tab bar's rectangle, whenever it changes. */
  tabBarRect: 'plus:tab-bar-rect',
  /** Renderer -> main (invoke): a tab drag started; resolves once main has the picture that follows it outside. */
  tabDragStart: 'plus:tab-drag-start',
  /** Renderer -> main: the dragged tab is back inside its window; hide that picture. */
  tabDragInside: 'plus:tab-drag-inside',
  /** Renderer -> main: a torn-off tab is at this screen point. */
  tabDragMove: 'plus:tab-drag-move',
  /** Renderer -> main (invoke): the drag ended here; resolves with where the tab should go. */
  tabDragEnd: 'plus:tab-drag-end',
  /** Main -> renderer: a dragged tab is (or is no longer) over this window's tab bar. */
  dropHint: 'plus:drop-hint',
  /** Renderer -> main: move every tab of the other windows into this one. */
  mergeAllWindows: 'plus:merge-all-windows',
  /** Main -> renderer: hand every tab to window `id` (Merge All Windows). */
  sendAllTabsTo: 'plus:send-all-tabs-to',
  /** Main -> renderer: this window closes while others stay open; close its tabs, then answer `confirmClose`. */
  requestWindowClose: 'plus:request-window-close'
} as const

/** Menu item id main expands into one entry per other window (`moveTabToWindow:<id>`). */
export const PLUS_WINDOW_LIST_PLACEHOLDER = 'plus:window-list'
