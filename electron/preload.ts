import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  IPC,
  type AutoSaveDraft,
  type DiagramPngRequest,
  type DocumentChangedEvent,
  type DraftResult,
  type DocumentMetadata,
  type DocumentStreamMessage,
  type DraftAppendResult,
  type DraftEditPayload,
  type ExportProgress,
  type ExportRequest,
  type OpenDialogResult,
  type OpenManyDone,
  type OpenManyProgress,
  type OpenResult,
  type PerformanceReport,
  type RestoredDraft,
  type SaveOptions,
  type Settings,
  type UpdateState,
  type WriteResult
} from './shared'
import { DocumentTextDecoder } from './documentDecoder'
import type { PlusMenuItem } from './plusMenu'
import type { PlusMessageBox } from './plusWindow'
import {
  PLUS_OPEN_ELSEWHERE,
  PLUS_WINDOW_IPC,
  type PlusDocumentTransfer,
  type PlusDropHint,
  type PlusHandoffResult,
  type PlusHandoffTarget,
  type PlusTabBarRect
} from './plusWindowTypes'

/** No message (not even progress on a large file) for this long means main is never going to answer. */
const READ_STREAM_INACTIVITY_TIMEOUT_MS = 15_000

/**
 * Pulls a document from main as UTF-8 chunks and decodes them as they arrive.
 *
 * The port is private to this one request, so chunks need no correlation id and a failed read
 * cannot leak into another open. Only the finished `OpenResult` crosses the context bridge.
 */
function readDocumentStream(filePath: string): Promise<OpenResult> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    const decoder = new DocumentTextDecoder()
    let metadata: DocumentMetadata | null = null
    let settled = false
    let inactivityTimer: ReturnType<typeof setTimeout>

    const settle = (result: OpenResult): void => {
      if (settled) return
      settled = true
      clearTimeout(inactivityTimer)
      port1.close()
      resolve(result)
    }

    // Main never replies if the port went missing or the sender was rejected (e.g. `openDocument`
    // failing before it reaches `streamDocumentToPort`); without this, the caller waits forever.
    const resetInactivityTimer = (): void => {
      clearTimeout(inactivityTimer)
      inactivityTimer = setTimeout(
        () => settle({ ok: false, error: 'Timed out waiting for the file to open.' }),
        READ_STREAM_INACTIVITY_TIMEOUT_MS
      )
    }

    port1.onmessage = (event: MessageEvent): void => {
      resetInactivityTimer()
      const message = event.data as DocumentStreamMessage
      switch (message.type) {
        case 'meta':
          metadata = { path: message.path, sizeBytes: message.sizeBytes, sizeProfile: message.sizeProfile }
          break
        case 'chunk':
          decoder.push(new Uint8Array(message.buffer, 0, message.byteLength))
          break
        case 'end':
          settle(
            metadata
              ? { ok: true, path: metadata.path, content: decoder.finish(), sizeBytes: metadata.sizeBytes, sizeProfile: metadata.sizeProfile }
              : { ok: false, error: 'open failed' }
          )
          break
        case 'error':
          // Moji Plus: the file is open in another window, which took it over; nothing to report.
          settle(message.error === PLUS_OPEN_ELSEWHERE ? { ok: false, canceled: true } : { ok: false, error: message.error })
          break
      }
    }
    // A chunk that fails to deserialize would otherwise leave the caller waiting for an `end`
    // that can no longer be trusted.
    port1.onmessageerror = (): void => settle({ ok: false, error: 'open failed' })
    port1.start()
    resetInactivityTimer()

    ipcRenderer.postMessage(IPC.readPathStream, filePath, [port2])
  })
}

const api = {
  getSettings: (): Promise<Settings> => ipcRenderer.invoke(IPC.getSettings),
  setSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke(IPC.setSettings, patch),
  getDrafts: (): Promise<RestoredDraft[]> => ipcRenderer.invoke(IPC.getDrafts),
  saveDraft: (draft: AutoSaveDraft): Promise<DraftResult> => ipcRenderer.invoke(IPC.saveDraft, draft),
  /** `batches` holds one entry per editor transaction, in order; they cannot be flattened. */
  appendDraftEdits: (id: string, batches: DraftEditPayload[][], expectedLength: number): Promise<DraftAppendResult> =>
    ipcRenderer.invoke(IPC.appendDraftEdits, id, batches, expectedLength),
  removeDraft: (id: string): Promise<DraftResult> => ipcRenderer.invoke(IPC.removeDraft, id),

  openDialog: (): Promise<OpenDialogResult> => ipcRenderer.invoke(IPC.openDialog),
  startOpenMany: (sessionId: string): Promise<void> => ipcRenderer.invoke(IPC.startOpenMany, sessionId),
  cancelOpenMany: (sessionId: string): Promise<void> => ipcRenderer.invoke(IPC.cancelOpenMany, sessionId),
  readPath: (filePath: string): Promise<OpenResult> => readDocumentStream(filePath),
  openLocalPath: (fileUrl: string): Promise<WriteResult> => ipcRenderer.invoke(IPC.openLocalPath, fileUrl),
  readSample: (sampleName: string): Promise<OpenResult> => ipcRenderer.invoke(IPC.readSample, sampleName),
  save: (filePath: string, content: string, options?: SaveOptions): Promise<WriteResult> =>
    ipcRenderer.invoke(IPC.save, filePath, content, options),
  saveAs: (content: string, suggestedName?: string): Promise<WriteResult> =>
    ipcRenderer.invoke(IPC.saveAs, content, suggestedName),
  exportAs: (request: ExportRequest): Promise<WriteResult> => ipcRenderer.invoke(IPC.export, request),
  cancelExport: (): Promise<void> => ipcRenderer.invoke(IPC.cancelExport),
  exportDiagramPng: (request: DiagramPngRequest): Promise<WriteResult> =>
    ipcRenderer.invoke(IPC.exportDiagramPng, request),
  confirmClose: (shouldClose: boolean): Promise<void> => ipcRenderer.invoke(IPC.confirmClose, shouldClose),
  /** Tells main the `onOpenDocument` listener is live, so a document opened by the OS while
   *  the window was still loading is delivered instead of silently dropped. */
  notifyReady: (): void => ipcRenderer.send(IPC.rendererReady),
  /** Ends the whole app through the unsaved-changes guard, not just this window — closing the
   *  window alone never quits on macOS, where the app stays running in the dock. */
  requestQuit: (): void => ipcRenderer.send(IPC.requestQuit),
  /** Replaces the set of open documents main watches for changes made by other applications. */
  watchDocuments: (paths: string[]): void => ipcRenderer.send(IPC.watchDocuments, paths),
  getUpdateState: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.getUpdateState),
  checkForUpdate: (): Promise<UpdateState> => ipcRenderer.invoke(IPC.checkForUpdate),
  getPerformanceReport: (): Promise<PerformanceReport> => ipcRenderer.invoke(IPC.getPerformanceReport),

  /** Resolve and authorize only a real File obtained from a drag-and-drop event. */
  getDroppedPath: (file: File): Promise<string> => {
    const filePath = webUtils.getPathForFile(file)
    return filePath ? ipcRenderer.invoke(IPC.authorizeDroppedPath, filePath) : Promise.resolve('')
  },

  onOpenDocument: (cb: (doc: DocumentMetadata) => void): (() => void) => {
    const listener = (_e: unknown, doc: DocumentMetadata): void => cb(doc)
    ipcRenderer.on(IPC.openDocument, listener)
    return () => ipcRenderer.removeListener(IPC.openDocument, listener)
  },
  onDocumentChanged: (cb: (event: DocumentChangedEvent) => void): (() => void) => {
    const listener = (_e: unknown, event: DocumentChangedEvent): void => cb(event)
    ipcRenderer.on(IPC.documentChanged, listener)
    return () => ipcRenderer.removeListener(IPC.documentChanged, listener)
  },
  onExportProgress: (cb: (progress: ExportProgress) => void): (() => void) => {
    const listener = (_e: unknown, progress: ExportProgress): void => cb(progress)
    ipcRenderer.on(IPC.exportProgress, listener)
    return () => ipcRenderer.removeListener(IPC.exportProgress, listener)
  },
  onOpenManyProgress: (cb: (progress: OpenManyProgress) => void): (() => void) => {
    const listener = (_e: unknown, progress: OpenManyProgress): void => cb(progress)
    ipcRenderer.on(IPC.openManyProgress, listener)
    return () => ipcRenderer.removeListener(IPC.openManyProgress, listener)
  },
  onOpenManyDone: (cb: (done: OpenManyDone) => void): (() => void) => {
    const listener = (_e: unknown, done: OpenManyDone): void => cb(done)
    ipcRenderer.on(IPC.openManyDone, listener)
    return () => ipcRenderer.removeListener(IPC.openManyDone, listener)
  },
  onCloseRequest: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.requestClose, listener)
    return () => ipcRenderer.removeListener(IPC.requestClose, listener)
  },
  onSelectAll: (cb: () => void): (() => void) => {
    const listener = (): void => cb()
    ipcRenderer.on(IPC.selectAll, listener)
    return () => ipcRenderer.removeListener(IPC.selectAll, listener)
  },
  onUpdateState: (cb: (state: UpdateState) => void): (() => void) => {
    const listener = (_e: unknown, state: UpdateState): void => cb(state)
    ipcRenderer.on(IPC.updateState, listener)
    return () => ipcRenderer.removeListener(IPC.updateState, listener)
  },
  /** Native window controls sit over the top bar; the renderer reserves room for them per OS. */
  platform: process.platform,
  /** macOS hides the traffic lights in fullscreen, so the room reserved for them must go too. */
  onFullscreenChange: (cb: (fullscreen: boolean) => void): (() => void) => {
    const listener = (_e: unknown, fullscreen: boolean): void => cb(fullscreen)
    ipcRenderer.on(IPC.fullscreenChanged, listener)
    return () => ipcRenderer.removeListener(IPC.fullscreenChanged, listener)
  },
  /** Moji Plus: the OS accent color as `#rrggbb`, or null where there is none. */
  getAccentColor: (): Promise<string | null> => ipcRenderer.invoke(IPC.getAccentColor),
  onAccentColorChange: (cb: (color: string | null) => void): (() => void) => {
    const listener = (_e: unknown, color: string | null): void => cb(color)
    ipcRenderer.on(IPC.accentColorChanged, listener)
    return () => ipcRenderer.removeListener(IPC.accentColorChanged, listener)
  },
  /** Moji Plus: window title, edited state and represented file of the active document. */
  setWindowDocument: (doc: { title: string; path: string | null; edited: boolean }): void =>
    ipcRenderer.send(IPC.setWindowDocument, doc),
  /** Moji Plus: describe the macOS menu bar; clicks come back through `onMenuCommand`. */
  setMenu: (items: PlusMenuItem[]): void => ipcRenderer.send(IPC.setMenu, items),
  onMenuCommand: (cb: (id: string) => void): (() => void) => {
    const listener = (_e: unknown, id: string): void => cb(id)
    ipcRenderer.on(IPC.menuCommand, listener)
    return () => ipcRenderer.removeListener(IPC.menuCommand, listener)
  },
  /** Moji Plus: native context menu; resolves with the chosen item's id, or null. */
  showContextMenu: (items: PlusMenuItem[], position?: { x: number; y: number }): Promise<string | null> =>
    ipcRenderer.invoke(IPC.showContextMenu, items, position),
  setContextMenuLabels: (labels: Record<string, string>): void => ipcRenderer.send(IPC.setContextMenuLabels, labels),
  /** Moji Plus: native alert (a sheet on macOS); resolves with the index of the button pressed. */
  showMessageBox: (box: PlusMessageBox): Promise<number> => ipcRenderer.invoke(IPC.showMessageBox, box),
  /** Moji Plus: Settings lives in its own window; changes made anywhere arrive here. */
  openSettingsWindow: (): void => ipcRenderer.send(IPC.openSettingsWindow),
  onSettingsChanged: (cb: (settings: Settings) => void): (() => void) => {
    const listener = (_e: unknown, settings: Settings): void => cb(settings)
    ipcRenderer.on(IPC.settingsChanged, listener)
    return () => ipcRenderer.removeListener(IPC.settingsChanged, listener)
  },
  /** Moji Plus: several windows and tabs moving between them (see FORK.md). */
  plusWindows: {
    newWindow: (): void => ipcRenderer.send(PLUS_WINDOW_IPC.newWindow),
    prepareWindow: (target: PlusHandoffTarget): Promise<number | null> => ipcRenderer.invoke(PLUS_WINDOW_IPC.prepareWindow, target),
    handoff: (transfer: PlusDocumentTransfer, target: PlusHandoffTarget): Promise<PlusHandoffResult> =>
      ipcRenderer.invoke(PLUS_WINDOW_IPC.handoff, transfer, target),
    onAdopt: (cb: (id: string, transfer: PlusDocumentTransfer) => void): (() => void) => {
      const listener = (_e: unknown, id: string, transfer: PlusDocumentTransfer): void => cb(id, transfer)
      ipcRenderer.on(PLUS_WINDOW_IPC.adopt, listener)
      // Main holds documents for this window until it knows the listener is mounted.
      ipcRenderer.send(PLUS_WINDOW_IPC.adoptReady)
      return () => ipcRenderer.removeListener(PLUS_WINDOW_IPC.adopt, listener)
    },
    adoptDone: (id: string, ok: boolean): void => ipcRenderer.send(PLUS_WINDOW_IPC.adoptDone, id, ok),
    closeEmptyWindow: (): void => ipcRenderer.send(PLUS_WINDOW_IPC.closeEmptyWindow),
    setTabBarRect: (rect: PlusTabBarRect | null): void => ipcRenderer.send(PLUS_WINDOW_IPC.tabBarRect, rect),
    tabDragStart: (start: { title: string; dark: boolean }): Promise<void> => ipcRenderer.invoke(PLUS_WINDOW_IPC.tabDragStart, start),
    tabDragInside: (): void => ipcRenderer.send(PLUS_WINDOW_IPC.tabDragInside),
    tabDragMove: (screenX: number, screenY: number): void => ipcRenderer.send(PLUS_WINDOW_IPC.tabDragMove, screenX, screenY),
    tabDragEnd: (end: { screenX: number; screenY: number; outside: boolean; cancel: boolean }): Promise<PlusHandoffTarget | null> =>
      ipcRenderer.invoke(PLUS_WINDOW_IPC.tabDragEnd, end),
    onDropHint: (cb: (hint: PlusDropHint) => void): (() => void) => {
      const listener = (_e: unknown, hint: PlusDropHint): void => cb(hint)
      ipcRenderer.on(PLUS_WINDOW_IPC.dropHint, listener)
      return () => ipcRenderer.removeListener(PLUS_WINDOW_IPC.dropHint, listener)
    },
    mergeAllWindows: (): void => ipcRenderer.send(PLUS_WINDOW_IPC.mergeAllWindows),
    onSendAllTabsTo: (cb: (id: number) => void): (() => void) => {
      const listener = (_e: unknown, id: number): void => cb(id)
      ipcRenderer.on(PLUS_WINDOW_IPC.sendAllTabsTo, listener)
      return () => ipcRenderer.removeListener(PLUS_WINDOW_IPC.sendAllTabsTo, listener)
    },
    onWindowCloseRequest: (cb: () => void): (() => void) => {
      const listener = (): void => cb()
      ipcRenderer.on(PLUS_WINDOW_IPC.requestWindowClose, listener)
      return () => ipcRenderer.removeListener(PLUS_WINDOW_IPC.requestWindowClose, listener)
    }
  }
}

export type RendererApi = typeof api

contextBridge.exposeInMainWorld('api', api)
