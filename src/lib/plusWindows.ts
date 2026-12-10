// Moji Plus: several windows and tabs moving between them (see FORK.md and
// openspec/changes/add-multi-window-tabs). App.tsx hands over an adapter to its document state;
// everything about windows, handoffs and tab dragging lives here.
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { PlusDocumentTransfer, PlusHandoffTarget, PlusTabBarRect, PlusWindowIdentity } from '../../electron/plusWindowTypes'

/** This window's id and abilities, from the URL main loaded it with (`?w=<id>&hit=0|1`). */
export const plusWindowIdentity: PlusWindowIdentity = (() => {
  const params = new URLSearchParams(window.location.search)
  const id = Number(params.get('w'))
  return { id: Number.isInteger(id) ? id : 0, canHitTest: params.get('hit') !== '0' }
})()

/** Part of every document id, so two windows never mint the same draft id. */
export const plusDocumentIdPrefix = `w${plusWindowIdentity.id}-`

export interface PlusWindowsAdapter {
  /** The document as it can travel: active text materialized and its draft flushed. */
  takeDocument: (docId: string) => Promise<PlusDocumentTransfer | null>
  /** Drops a tab that now lives in another window, leaving its draft alone. Returns the tabs left. */
  releaseDocument: (docId: string) => number
  adoptDocument: (transfer: PlusDocumentTransfer) => void
  /** Closes every tab through the tab-close guard; true when none is left. */
  closeAllDocuments: () => Promise<boolean>
  documentIds: () => string[]
  activeDocumentId: () => string | null
}

export interface PlusWindowActions {
  newWindow: () => void
  moveTabToNewWindow: (docId?: string) => void
  moveTabToWindow: (windowId: number, docId?: string) => void
  mergeAllWindows: () => void
}

/** Pointer travel before a press on a tab becomes a drag. */
const DRAG_THRESHOLD_PX = 6
/** How far outside the window the pointer goes before the tab is torn off. */
const TEAR_DISTANCE_PX = 24
const MOVE_THROTTLE_MS = 16

/**
 * Resolves after a paint and, when the active document has just changed, once its preview has
 * rendered (it waits on a debounce and a worker) and the page has stopped changing, after at most
 * SETTLE_MAX_MS. An empty document, or no preview, simply waits the limit.
 */
const SETTLE_QUIET_MS = 50
const SETTLE_MAX_MS = 600
function settled(switched: boolean): Promise<void> {
  const afterPaint = (resolve: () => void): number => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  if (!switched) return new Promise((resolve) => afterPaint(resolve))
  return new Promise((resolve) => {
    let quiet = 0
    let limit = 0
    const observer = new MutationObserver(() => wait())
    const done = (): void => {
      clearTimeout(quiet)
      clearTimeout(limit)
      observer.disconnect()
      afterPaint(resolve)
    }
    const wait = (): void => {
      clearTimeout(quiet)
      const preview = document.querySelector('.markdown-body')
      if (preview && preview.textContent?.trim()) quiet = window.setTimeout(done, SETTLE_QUIET_MS)
    }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    limit = window.setTimeout(done, SETTLE_MAX_MS)
    // The old document is still on screen until the first change.
    requestAnimationFrame(() => requestAnimationFrame(wait))
  })
}

let tabPointerDown: ((event: ReactPointerEvent<HTMLElement>, docId: string) => void) | null = null

/** Hook for DocumentTabs: a press on a tab may become a drag out of the window. */
export function plusTabPointerDown(event: ReactPointerEvent<HTMLElement>, docId: string): void {
  tabPointerDown?.(event, docId)
}

let windowActions: PlusWindowActions | null = null

/** For the tab context menu, which lives outside React state. */
export function plusWindowActions(): PlusWindowActions | null {
  return windowActions
}

/** The header the user drops a tab on: the toolbar, plus the tab bar when it is shown. */
function dropZone(): PlusTabBarRect | null {
  const rects = [document.querySelector('.plus-toolbar'), document.querySelector('.document-tabs')]
    .map((element) => element?.getBoundingClientRect())
    .filter((rect): rect is DOMRect => rect !== undefined && rect.width > 0 && rect.height > 0)
  if (rects.length === 0) return null
  const left = Math.min(...rects.map((rect) => rect.left))
  const top = Math.min(...rects.map((rect) => rect.top))
  const right = Math.max(...rects.map((rect) => rect.right))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) }
}

export function usePlusWindows(adapter: PlusWindowsAdapter): PlusWindowActions {
  const adapterRef = useRef(adapter)
  adapterRef.current = adapter
  const busyRef = useRef(false)

  const actionsRef = useRef<PlusWindowActions | null>(null)
  if (!actionsRef.current) {
    /**
     * Moves one document. The target is made ready first, so the text is read only when it can
     * leave at once; the tab goes only after the target confirms it shows the document.
     */
    const handOff = async (docId: string, target: PlusHandoffTarget): Promise<boolean> => {
      if (busyRef.current) return false
      busyRef.current = true
      try {
        const windowId = await window.api.plusWindows.prepareWindow(target)
        if (windowId === null) return false
        const transfer = await adapterRef.current.takeDocument(docId)
        if (!transfer) return false
        const result = await window.api.plusWindows.handoff(transfer, { kind: 'window', id: windowId })
        if (!result.ok) return false
        if (adapterRef.current.releaseDocument(docId) === 0) window.api.plusWindows.closeEmptyWindow()
        return true
      } finally {
        busyRef.current = false
      }
    }
    const current = (docId?: string): string | null => docId ?? adapterRef.current.activeDocumentId()
    actionsRef.current = {
      newWindow: () => window.api.plusWindows.newWindow(),
      moveTabToNewWindow: (docId) => {
        const id = current(docId)
        // A window's only tab already has a window of its own.
        if (id && adapterRef.current.documentIds().length > 1) void handOff(id, { kind: 'new' })
      },
      moveTabToWindow: (windowId, docId) => {
        const id = current(docId)
        if (id) void handOff(id, { kind: 'window', id: windowId })
      },
      mergeAllWindows: () => window.api.plusWindows.mergeAllWindows()
    }
    handOffRef.current = handOff
  }
  const actions = actionsRef.current

  useEffect(() => {
    windowActions = actions
    return () => {
      if (windowActions === actions) windowActions = null
    }
  }, [actions])

  // Documents arriving from other windows.
  useEffect(() => window.api.plusWindows.onAdopt((id, transfer) => {
    try {
      adapterRef.current.adoptDocument(transfer)
      window.api.plusWindows.adoptDone(id, true)
    } catch {
      window.api.plusWindows.adoptDone(id, false)
    }
  }), [])

  // Merge All Windows: this window gives every tab, in order, to the window that asked.
  useEffect(() => window.api.plusWindows.onSendAllTabsTo((windowId) => {
    void (async () => {
      if (adapterRef.current.documentIds().length === 0) {
        window.api.plusWindows.closeEmptyWindow()
        return
      }
      for (const docId of adapterRef.current.documentIds()) {
        if (!(await handOffRef.current?.(docId, { kind: 'window', id: windowId }))) return
      }
    })()
  }), [])

  // Closing this window while others stay open closes its tabs, asking about unsaved work.
  useEffect(() => window.api.plusWindows.onWindowCloseRequest(() => {
    void adapterRef.current.closeAllDocuments().then((closed) => window.api.confirmClose(closed))
  }), [])

  // Where a tab can be dropped on this window, kept current for main's hit test.
  useEffect(() => {
    let frame = 0
    let last = ''
    const report = (): void => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const rect = dropZone()
        const key = JSON.stringify(rect)
        if (key === last) return
        last = key
        window.api.plusWindows.setTabBarRect(rect)
      })
    }
    const resize = new ResizeObserver(report)
    const observed = new Set<Element>()
    const observe = (): void => {
      for (const element of document.querySelectorAll('.plus-toolbar, .document-tabs')) {
        if (!observed.has(element)) {
          observed.add(element)
          resize.observe(element)
        }
      }
      report()
    }
    // The tab bar comes and goes with the documents.
    const mutations = new MutationObserver(observe)
    mutations.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', report)
    observe()
    return () => {
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      window.removeEventListener('resize', report)
    }
  }, [])

  // The marker on this window while a tab from another window is over it.
  useEffect(() => window.api.plusWindows.onDropHint((hint) => {
    const root = document.documentElement
    if (hint.active) root.setAttribute('data-plus-drop-target', '')
    else root.removeAttribute('data-plus-drop-target')
  }), [])

  // Dragging a tab out of the window.
  useEffect(() => {
    tabPointerDown = (event, docId) => {
      if (event.button !== 0 || (event.target as HTMLElement).closest('.document-tab__close')) return
      const tab = event.currentTarget
      const startX = event.clientX
      const startY = event.clientY
      const pointerId = event.pointerId
      let dragging = false
      let torn = false
      let lastMove = 0
      const root = document.documentElement
      // Where the pointer holds the tab, so the ghost keeps that grip.
      const tabRect = tab.getBoundingClientRect()
      const grabX = startX - tabRect.left
      const grabY = startY - tabRect.top
      let ghost: HTMLElement | null = null
      const placeGhost = (e: PointerEvent): void => {
        if (ghost) ghost.style.transform = `translate(${e.clientX - grabX}px, ${e.clientY - grabY}px)`
      }

      const outside = (e: PointerEvent): boolean =>
        e.clientX < -TEAR_DISTANCE_PX ||
        e.clientY < -TEAR_DISTANCE_PX ||
        e.clientX > window.innerWidth + TEAR_DISTANCE_PX ||
        e.clientY > window.innerHeight + TEAR_DISTANCE_PX

      const cleanup = (): void => {
        window.removeEventListener('pointermove', onMove, true)
        window.removeEventListener('pointerup', onUp, true)
        window.removeEventListener('pointercancel', onCancel, true)
        window.removeEventListener('keydown', onKey, true)
        tab.removeAttribute('data-plus-dragging')
        root.removeAttribute('data-plus-tab-torn')
        root.removeAttribute('data-plus-tab-dragging')
        if (tab.hasPointerCapture(pointerId)) tab.releasePointerCapture(pointerId)
      }

      const onMove = (e: PointerEvent): void => {
        if (e.pointerId !== pointerId) return
        if (!dragging) {
          if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return
          dragging = true
          root.setAttribute('data-plus-tab-dragging', '')
          // Keeps the pointer's events coming while it is outside the window.
          tab.setPointerCapture(pointerId)
          // The dragged tab becomes the active one, as in browsers, so the thumbnail main takes for
          // the picture outside the window shows its document. The drag feedback appears once that
          // thumbnail is taken, so it is not in it.
          const switched = adapterRef.current.activeDocumentId() !== docId
          if (switched) tab.querySelector<HTMLElement>('.document-tab__label')?.click()
          const title = tab.querySelector('.document-tab__title')?.textContent ?? tab.textContent ?? ''
          const created = document.createElement('div')
          created.className = 'plus-tab-drag-ghost'
          created.textContent = title
          created.style.width = `${tabRect.width}px`
          created.style.height = `${tabRect.height}px`
          ghost = created
          void settled(switched)
            .then(() => window.api.plusWindows.tabDragStart({ title, dark: root.dataset.theme === 'dark' }))
            .catch(() => undefined)
            .then(() => {
              // The drag may have ended meanwhile.
              if (ghost !== created) return
              tab.setAttribute('data-plus-dragging', '')
              document.body.append(created)
            })
        }
        placeGhost(e)
        const isOutside = outside(e)
        if (isOutside !== torn) {
          torn = isOutside
          root.toggleAttribute('data-plus-tab-torn', torn)
          if (!torn) window.api.plusWindows.tabDragInside()
        }
        if (torn && plusWindowIdentity.canHitTest && e.timeStamp - lastMove >= MOVE_THROTTLE_MS) {
          lastMove = e.timeStamp
          window.api.plusWindows.tabDragMove(e.screenX, e.screenY)
        }
      }

      /** Back to the tab's place when it stays, gone at once when it leaves the window. */
      const dropGhost = (stays: boolean): void => {
        const element = ghost
        ghost = null
        if (!element) return
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        if (!stays || reduceMotion) {
          element.remove()
          return
        }
        const home = tab.getBoundingClientRect()
        element.classList.add('plus-tab-drag-ghost--returning')
        element.style.transform = `translate(${home.left}px, ${home.top}px)`
        element.addEventListener('transitionend', () => element.remove(), { once: true })
        setTimeout(() => element.remove(), 400)
      }

      const finish = (e: PointerEvent | null, cancel: boolean): void => {
        cleanup()
        if (!dragging) {
          dropGhost(false)
          return
        }
        // The click that ends a drag must not also select the tab.
        window.addEventListener('click', stopClick, true)
        setTimeout(() => window.removeEventListener('click', stopClick, true), 0)
        const end = { screenX: e?.screenX ?? 0, screenY: e?.screenY ?? 0, outside: e ? outside(e) : false, cancel }
        void window.api.plusWindows.tabDragEnd(end).then((target) => {
          // A window's only tab dropped outside every window has nowhere new to go.
          const moves = target !== null && !(target.kind === 'new' && adapterRef.current.documentIds().length < 2)
          dropGhost(!moves)
          if (moves) void handOffRef.current?.(docId, target)
        })
      }
      const stopClick = (click: MouseEvent): void => click.stopPropagation()
      const onUp = (e: PointerEvent): void => {
        if (e.pointerId === pointerId) finish(e, false)
      }
      const onCancel = (e: PointerEvent): void => {
        if (e.pointerId === pointerId) finish(null, true)
      }
      const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        finish(null, true)
      }

      window.addEventListener('pointermove', onMove, true)
      window.addEventListener('pointerup', onUp, true)
      window.addEventListener('pointercancel', onCancel, true)
      window.addEventListener('keydown', onKey, true)
    }
    return () => {
      tabPointerDown = null
    }
  }, [])

  return actions
}

/** Set once per window by `usePlusWindows`; the drag and Merge All reuse the same handoff. */
const handOffRef: { current: ((docId: string, target: PlusHandoffTarget) => Promise<boolean>) | null } = { current: null }
