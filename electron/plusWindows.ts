// Moji Plus: the registry of main windows (see FORK.md and openspec/changes/add-multi-window-tabs).
// main.ts keeps its structure and asks here for "the sender's window", "the focused window" or
// "every window" where it used to read a single `mainWindow`.
import { app, BrowserWindow, screen, type WebContents } from 'electron'
import type { SessionEntry, Settings } from './shared'
import { isDraftId } from './draftStore'
import { isMarkdown } from './ipcInput'
import {
  PLUS_WINDOW_LIST_PLACEHOLDER,
  type PlusDocumentTransfer,
  type PlusHandoffTarget,
  type PlusTabBarRect,
  type PlusWindowSession
} from './plusWindowTypes'
import type { PlusMenuItem } from './plusMenu'

export interface MainWindowRecord {
  /** `webContents.id`: stable for the window's life, also across a renderer reload. */
  readonly id: number
  readonly win: BrowserWindow
  readonly order: number
  /** The renderer's `onOpenDocument` listener is mounted (IPC.rendererReady). */
  rendererReady: boolean
  /** The renderer's adopt listener is mounted. */
  adoptReady: boolean
  /** Files waiting for `rendererReady`. */
  pendingOpenPaths: string[]
  /** True from a close request until the renderer answers `confirmClose`. */
  closePending: boolean
  /** The renderer approved closing: the next `close` event goes through. */
  allowClose: boolean
  /** What the window shows, as its renderer last reported it (its init entry until then). */
  session: PlusWindowSession
  /** The first restored window also takes the recovery drafts no window lists. */
  adoptOrphanDrafts: boolean
  watchedPaths: string[]
  /** The menu bar model the renderer described, applied while this window has the focus. */
  menu: unknown
  tabBar: PlusTabBarRect | null
  boundsTimer: NodeJS.Timeout | null
  lastFocusedAt: number
}

const records = new Map<number, MainWindowRecord>()
let nextOrder = 0
let focusClock = 0

export function registerMainWindow(win: BrowserWindow, session: PlusWindowSession, adoptOrphanDrafts: boolean): MainWindowRecord {
  const record: MainWindowRecord = {
    id: win.webContents.id,
    win,
    order: nextOrder++,
    rendererReady: false,
    adoptReady: false,
    pendingOpenPaths: [],
    closePending: false,
    allowClose: false,
    session: { documents: session.documents, activeIndex: session.activeIndex, viewMode: session.viewMode, outlineVisible: session.outlineVisible },
    adoptOrphanDrafts,
    watchedPaths: [],
    menu: null,
    tabBar: null,
    boundsTimer: null,
    lastFocusedAt: 0
  }
  records.set(record.id, record)
  return record
}

export function unregisterMainWindow(record: MainWindowRecord): void {
  if (record.boundsTimer) clearTimeout(record.boundsTimer)
  record.boundsTimer = null
  records.delete(record.id)
}

/** Live main windows in creation order. */
export function mainWindowRecords(): MainWindowRecord[] {
  return [...records.values()].filter((record) => !record.win.isDestroyed()).sort((a, b) => a.order - b.order)
}

export function recordForSender(sender: WebContents): MainWindowRecord | undefined {
  const record = records.get(sender.id)
  return record && !record.win.isDestroyed() && record.win.webContents === sender ? record : undefined
}

export function recordById(id: number): MainWindowRecord | undefined {
  const record = records.get(id)
  return record && !record.win.isDestroyed() ? record : undefined
}

export function markFocused(record: MainWindowRecord): void {
  focusClock += 1
  record.lastFocusedAt = focusClock
}

/** The focused main window, or the one focused last (the Settings window has the focus, or none). */
export function focusedRecord(): MainWindowRecord | undefined {
  const focused = BrowserWindow.getFocusedWindow()
  const live = mainWindowRecords()
  return live.find((record) => record.win === focused) ?? live.sort((a, b) => b.lastFocusedAt - a.lastFocusedAt)[0]
}

/** Focused window first, then the others from the most recently used. */
export function recordsByRecentFocus(): MainWindowRecord[] {
  const first = focusedRecord()
  return mainWindowRecords().sort((a, b) => (a === first ? -1 : b === first ? 1 : b.lastFocusedAt - a.lastFocusedAt))
}

/** The window that shows `path`, if any: a file lives in one window. */
export function ownerOfPath(path: string): MainWindowRecord | undefined {
  return mainWindowRecords().find((record) => record.session.documents.some((entry) => entry.path === path))
}

export function revealWindow(record: MainWindowRecord): void {
  if (record.win.isDestroyed()) return
  if (record.win.isMinimized()) record.win.restore()
  record.win.show()
  record.win.focus()
}

/** Draft ids listed by any window, to tell a window's own drafts from orphans. */
export function listedDraftIds(): Set<string> {
  const ids = new Set<string>()
  for (const record of mainWindowRecords()) {
    for (const entry of record.session.documents) if (entry.draftId) ids.add(entry.draftId)
  }
  return ids
}

/** Every window as it should come back, with its bounds read from the window itself. */
export function windowSessionsSnapshot(): PlusWindowSession[] {
  const focused = focusedRecord()
  return mainWindowRecords().map((record) => {
    const { win, session } = record
    return {
      documents: session.documents,
      activeIndex: session.activeIndex,
      bounds: win.getNormalBounds(),
      ...(win.isMaximized() ? { maximized: true } : {}),
      ...(session.viewMode ? { viewMode: session.viewMode } : {}),
      ...(session.outlineVisible === undefined ? {} : { outlineVisible: session.outlineVisible }),
      ...(record === focused ? { focused: true } : {})
    }
  })
}

/** The settings as one window sees them: its own tabs and layout instead of the global ones. */
export function settingsForWindow(settings: Settings, record: MainWindowRecord): Settings {
  const { windowSessions: _omit, ...rest } = settings
  return {
    ...rest,
    session: { documents: record.session.documents, activeIndex: record.session.activeIndex },
    viewMode: record.session.viewMode ?? settings.viewMode,
    outlineVisible: record.session.outlineVisible ?? settings.outlineVisible
  }
}

/** False on Linux Wayland, where a window cannot know where it or the others are on screen. */
export function canHitTestWindows(): boolean {
  if (process.platform !== 'linux') return true
  if (app.commandLine.getSwitchValue('ozone-platform') === 'x11') return true
  return process.env['XDG_SESSION_TYPE'] !== 'wayland'
}

/** The window whose tab bar is under a screen point, most recently focused first. */
export function windowUnderPoint(screenX: number, screenY: number, exclude: MainWindowRecord): { record: MainWindowRecord; x: number } | null {
  if (!canHitTestWindows()) return null
  for (const record of mainWindowRecords().sort((a, b) => b.lastFocusedAt - a.lastFocusedAt)) {
    if (record === exclude || !record.win.isVisible() || record.win.isMinimized()) continue
    const content = record.win.getContentBounds()
    const inside = screenX >= content.x && screenX < content.x + content.width && screenY >= content.y && screenY < content.y + content.height
    if (!inside) continue
    const bar = record.tabBar
    if (!bar) return null
    const x = screenX - content.x
    const y = screenY - content.y
    // A window above the others hides them: stop at the first one under the point.
    return x >= bar.x && x < bar.x + bar.width && y >= bar.y && y < bar.y + bar.height ? { record, x } : null
  }
  return null
}

/** Where a window opened by a torn-off tab goes: its tab bar under the pointer, on screen. */
export function boundsForTornTab(source: BrowserWindow, screenX: number, screenY: number): Electron.Rectangle {
  const { width, height } = source.getNormalBounds()
  const area = screen.getDisplayNearestPoint({ x: Math.round(screenX), y: Math.round(screenY) }).workArea
  const x = Math.round(screenX - Math.min(160, width / 3))
  const y = Math.round(screenY - 66)
  return {
    width,
    height,
    x: Math.min(Math.max(x, area.x), area.x + Math.max(0, area.width - width)),
    y: Math.min(Math.max(y, area.y), area.y + Math.max(0, area.height - height))
  }
}

/** A new empty window opens a little below and right of the focused one, as document apps do. */
export function cascadedBounds(from: BrowserWindow | undefined, fallback: Settings['windowBounds']): Partial<Electron.Rectangle> {
  if (!from || from.isDestroyed()) return fallback ?? { width: 1000, height: 760 }
  const bounds = from.getNormalBounds()
  const area = screen.getDisplayMatching(bounds).workArea
  const step = 28
  const x = bounds.x + step + bounds.width > area.x + area.width ? area.x : bounds.x + step
  const y = bounds.y + step + bounds.height > area.y + area.height ? area.y : bounds.y + step
  return { x, y, width: bounds.width, height: bounds.height }
}

/** Replaces the window-list placeholder with one item per other window, named by its title. */
export function expandWindowList(value: unknown, self: MainWindowRecord): unknown {
  if (!Array.isArray(value)) return value
  return value.map((raw): unknown => {
    if (!raw || typeof raw !== 'object') return raw
    const item = raw as Record<string, unknown>
    if (item['id'] === PLUS_WINDOW_LIST_PLACEHOLDER) {
      const others = mainWindowRecords().filter((record) => record !== self)
      const submenu: PlusMenuItem[] = others.map((record) => ({ id: `moveTabToWindow:${record.id}`, label: record.win.getTitle() }))
      const { id: _id, ...rest } = item
      return { ...rest, submenu, enabled: item['enabled'] !== false && others.length > 0 }
    }
    return Array.isArray(item['submenu']) ? { ...item, submenu: expandWindowList(item['submenu'], self) } : item
  })
}

/** Moves a tab's session entry from one window to another, so ownership changes at once. */
export function moveSessionEntry(source: MainWindowRecord, target: MainWindowRecord, transfer: PlusDocumentTransfer): void {
  const matches = (entry: SessionEntry): boolean =>
    (transfer.draftId !== null && entry.draftId === transfer.draftId) || (transfer.path !== null && entry.path === transfer.path)
  source.session = { ...source.session, documents: source.session.documents.filter((entry) => !matches(entry)) }
  if (transfer.readOnly) return
  const entry: SessionEntry = {
    ...(transfer.path ? { path: transfer.path } : {}),
    ...(transfer.draftId ? { draftId: transfer.draftId } : {}),
    ...(transfer.scrollLine ? { scrollLine: transfer.scrollLine } : {})
  }
  target.session = {
    ...target.session,
    documents: [...target.session.documents.filter((item) => !matches(item)), entry],
    activeIndex: target.session.documents.length
  }
}

/** Far past any real document; a handoff is a one-off copy, but it still has a ceiling. */
const MAX_TRANSFER_CHARS = 512 * 1024 * 1024

export function sanitizeTransfer(value: unknown): PlusDocumentTransfer | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (typeof raw['content'] !== 'string' || raw['content'].length > MAX_TRANSFER_CHARS) return null
  const path = raw['path'] === null ? null : isMarkdown(raw['path']) ? raw['path'] : undefined
  if (path === undefined) return null
  const savedContent = raw['savedContent'] === null ? null : typeof raw['savedContent'] === 'string' ? raw['savedContent'] : undefined
  if (savedContent === undefined) return null
  const draftId = raw['draftId'] === null ? null : isDraftId(raw['draftId']) ? raw['draftId'] : undefined
  if (draftId === undefined) return null
  const size = raw['sizeProfile']
  const change = raw['externalChange']
  const line = raw['scrollLine']
  return {
    path,
    title: typeof raw['title'] === 'string' ? raw['title'].slice(0, 512) : null,
    content: raw['content'],
    savedContent,
    dirty: raw['dirty'] === true,
    draftId,
    draftInSync: raw['draftInSync'] === true,
    readOnly: raw['readOnly'] === true,
    ...(size === 'normal' || size === 'large' || size === 'very-large' ? { sizeProfile: size } : {}),
    externalChange: change === 'modified' || change === 'deleted' ? change : null,
    ...(typeof line === 'number' && Number.isFinite(line) && line > 0 ? { scrollLine: Math.min(line, 10_000_000) } : {})
  }
}

export function sanitizeHandoffTarget(value: unknown): PlusHandoffTarget | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (raw['kind'] === 'window' && typeof raw['id'] === 'number' && Number.isInteger(raw['id'])) return { kind: 'window', id: raw['id'] }
  if (raw['kind'] !== 'new') return null
  const finite = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) ? n : undefined)
  const screenX = finite(raw['screenX'])
  const screenY = finite(raw['screenY'])
  return screenX !== undefined && screenY !== undefined ? { kind: 'new', screenX, screenY } : { kind: 'new' }
}

export function sanitizeTabBarRect(value: unknown): PlusTabBarRect | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const numbers = ['x', 'y', 'width', 'height'].map((key) => raw[key])
  if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 100_000)) return null
  const [x, y, width, height] = numbers as number[]
  return width > 0 && height > 0 ? { x, y, width, height } : null
}
