// Moji Plus: the picture that follows a tab dragged out of its window (see FORK.md).
// A renderer cannot draw outside its window, so main shows a small click-through window
// with the tab and a thumbnail of the document, as Safari does. No script runs in it.
import { BrowserWindow } from 'electron'

export interface PlusTabGhostStart {
  title: string
  dark: boolean
}

const CHIP_HEIGHT = 30
const THUMB_WIDTH = 240
const MARGIN = 12 // room for the shadow around the content
const GAP = 6

interface Ghost {
  win: BrowserWindow
  width: number
  fullHeight: number
  compactHeight: number
  compact: boolean
  ready: boolean
  pending: { x: number; y: number } | null
}

let ghost: Ghost | null = null
/** Bumped by every start and close, so a slow capture never revives a finished drag. */
let generation = 0

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

export function sanitizeTabGhostStart(value: unknown): PlusTabGhostStart | null {
  if (!value || typeof value !== 'object') return null
  const { title, dark } = value as Record<string, unknown>
  if (typeof title !== 'string' || typeof dark !== 'boolean') return null
  return { title: title.slice(0, 200), dark }
}

function ghostHtml(start: PlusTabGhostStart, thumb: string | null, thumbHeight: number): string {
  const ink = start.dark ? '#f5f5f7' : '#1d1d1f'
  const chip = start.dark ? 'rgba(58,58,60,0.96)' : 'rgba(255,255,255,0.96)'
  const line = start.dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)'
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
html,body{margin:0;background:transparent;overflow:hidden;-webkit-user-select:none;cursor:default}
body{padding:${MARGIN}px;font:500 13px -apple-system,BlinkMacSystemFont,'Segoe UI Variable','Segoe UI',Inter,system-ui,sans-serif;color:${ink}}
.chip{height:${CHIP_HEIGHT}px;line-height:${CHIP_HEIGHT}px;padding:0 18px;border-radius:999px;background:${chip};
  box-shadow:0 0 0 0.5px ${line},0 4px 12px rgba(0,0,0,0.22);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  max-width:${THUMB_WIDTH - 36}px;display:inline-block}
.thumb{display:block;margin-top:${GAP}px;width:${THUMB_WIDTH}px;height:${thumbHeight}px;border-radius:8px;
  box-shadow:0 0 0 0.5px ${line},0 8px 24px rgba(0,0,0,0.28);opacity:0.92}
</style></head><body><div class="chip">${escapeHtml(start.title)}</div>${thumb ? `<img class="thumb" src="${thumb}" alt="">` : ''}</body></html>`
}

/**
 * Prepares the ghost for a drag that started in `source`: a thumbnail of the window as it is
 * now, under a chip with the tab's title. It stays hidden until the tab leaves the window.
 * Resolves once the thumbnail is taken, so the page can then show its drag feedback.
 */
export async function startTabGhost(source: BrowserWindow, start: PlusTabGhostStart): Promise<void> {
  closeTabGhost()
  const mine = ++generation
  let thumb: string | null = null
  let thumbHeight = 0
  try {
    const image = await source.webContents.capturePage()
    const size = image.getSize()
    if (size.width > 0 && size.height > 0) {
      thumbHeight = Math.round((THUMB_WIDTH * size.height) / size.width)
      thumb = image.resize({ width: THUMB_WIDTH * 2, quality: 'good' }).toDataURL()
    }
  } catch {
    // Without a thumbnail the chip alone still shows what is being dragged.
  }
  if (mine !== generation || source.isDestroyed()) return
  // A source window that closes or crashes mid-drag never sends the end of it.
  source.webContents.once('destroyed', () => {
    if (mine === generation) closeTabGhost()
  })

  void createGhost(start, thumb, thumbHeight)
}

async function createGhost(start: PlusTabGhostStart, thumb: string | null, thumbHeight: number): Promise<void> {
  const width = THUMB_WIDTH + MARGIN * 2
  const compactHeight = CHIP_HEIGHT + MARGIN * 2
  const fullHeight = thumb ? compactHeight + GAP + thumbHeight : compactHeight
  const win = new BrowserWindow({
    width,
    height: fullHeight,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      javascript: false
    }
  })
  win.setIgnoreMouseEvents(true)
  win.setAlwaysOnTop(true, 'pop-up-menu')
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  const current: Ghost = { win, width, fullHeight, compactHeight, compact: false, ready: false, pending: null }
  ghost = current
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ghostHtml(start, thumb, thumbHeight))}`).catch(() => {})
  if (ghost !== current || win.isDestroyed()) return
  current.ready = true
  if (current.pending) moveTabGhost(current.pending.x, current.pending.y, current.compact)
}

/**
 * Shows the ghost under the pointer. `compact` keeps only the chip, for when the tab is over a
 * window that would take it, as a tab and not a new window.
 */
export function moveTabGhost(screenX: number, screenY: number, compact: boolean): void {
  if (!ghost || ghost.win.isDestroyed()) return
  ghost.compact = compact
  if (!ghost.ready) {
    ghost.pending = { x: screenX, y: screenY }
    return
  }
  const height = compact ? ghost.compactHeight : ghost.fullHeight
  // The pointer holds the chip a little in from its left edge, as it held the tab.
  ghost.win.setBounds({
    x: Math.round(screenX - MARGIN - 40),
    y: Math.round(screenY - MARGIN - CHIP_HEIGHT / 2),
    width: ghost.width,
    height
  })
  if (!ghost.win.isVisible()) ghost.win.showInactive()
}

/** Hides the ghost while the tab is back inside its own window, where the page draws it. */
export function hideTabGhost(): void {
  if (ghost && !ghost.win.isDestroyed() && ghost.win.isVisible()) ghost.win.hide()
  if (ghost) ghost.pending = null
}

export function closeTabGhost(): void {
  generation++
  if (ghost && !ghost.win.isDestroyed()) ghost.win.destroy()
  ghost = null
}
