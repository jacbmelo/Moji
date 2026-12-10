// Moji Plus: the session of several windows (see FORK.md). `settings.windowSessions` holds every
// window; the upstream `settings.session` keeps only the focused window's tabs, which is what an
// older version reads after a downgrade.
import { isWindowBounds, sanitizeSession } from './ipcInput'
import type { SessionState, Settings } from './shared'
import type { PlusWindowSession } from './plusWindowTypes'

/** Far beyond real use; bounds what settings.json can carry. */
const MAX_WINDOWS = 32

export function sanitizeWindowSessions(
  value: unknown,
  sanitizeBounds: (value: unknown) => PlusWindowSession['bounds']
): PlusWindowSession[] | undefined {
  if (!Array.isArray(value)) return undefined
  const windows: PlusWindowSession[] = []
  let focusSeen = false
  for (const raw of value.slice(0, MAX_WINDOWS)) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    const session = sanitizeSession(item)
    if (!session) continue
    const bounds = isWindowBounds(item['bounds']) ? sanitizeBounds(item['bounds']) : undefined
    const focused = item['focused'] === true && !focusSeen
    if (focused) focusSeen = true
    windows.push({
      documents: session.documents,
      activeIndex: session.activeIndex,
      ...(bounds ? { bounds } : {}),
      ...(item['maximized'] === true ? { maximized: true } : {}),
      ...(item['viewMode'] === 'edit' || item['viewMode'] === 'view' ? { viewMode: item['viewMode'] } : {}),
      ...(typeof item['outlineVisible'] === 'boolean' ? { outlineVisible: item['outlineVisible'] } : {}),
      ...(focused ? { focused: true } : {})
    })
  }
  return windows
}

/**
 * The windows to restore: the saved list, or the session of a version without several windows
 * read as one window with the global layout.
 */
export function savedWindowSessions(settings: Settings): PlusWindowSession[] {
  if (settings.windowSessions) return settings.windowSessions
  if (!settings.session) return []
  return [{
    documents: settings.session.documents,
    activeIndex: settings.session.activeIndex,
    ...(settings.windowBounds ? { bounds: settings.windowBounds } : {}),
    ...(settings.windowMaximized ? { maximized: true } : {}),
    viewMode: settings.viewMode,
    outlineVisible: settings.outlineVisible,
    focused: true
  }]
}

/** The focused window's tabs in the upstream shape. */
export function focusedSessionState(windows: PlusWindowSession[]): SessionState | undefined {
  const window = windows.find((item) => item.focused) ?? windows[0]
  return window ? { documents: window.documents, activeIndex: window.activeIndex } : undefined
}
