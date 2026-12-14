export type NoticeKind = 'info' | 'success' | 'warning' | 'error' | 'progress'

export type NoticeAction = {
  label: string
  run: () => void
}

export type NoticeProgress = {
  completed: number
  total: number
}

export type Notice = {
  message: string
  kind: NoticeKind
  progress?: NoticeProgress
  actions?: NoticeAction[]
  persistent?: boolean
  onDismiss?: () => void
}

export type ToastEntry = Notice & {
  key: string
  instance: number
  /** 由同 key 的 progress 原位演进，渲染层跳过入场位移，直接进入结果展示或倒计时淡出 */
  fromProgress: boolean
}

export const TOAST_DURATION_DEFAULT_MS = 2800
export const TOAST_DURATION_IMPORTANT_MS = 6000

export function normalizeProgress(progress?: NoticeProgress): NoticeProgress | undefined {
  if (!progress || !Number.isFinite(progress.total) || progress.total <= 0) {
    return undefined
  }
  const total = Math.max(1, Math.floor(progress.total))
  const rawCompleted = Number.isFinite(progress.completed) ? Math.floor(progress.completed) : 0
  const completed = Math.min(total, Math.max(0, rawCompleted))
  return { completed, total }
}

export function isImportantKind(kind: NoticeKind): boolean {
  return kind === 'error' || kind === 'warning'
}

export function duration(notice: Pick<Notice, 'kind' | 'persistent'>): number | null {
  if (notice.persistent || notice.kind === 'progress') return null
  if (isImportantKind(notice.kind)) return TOAST_DURATION_IMPORTANT_MS
  return TOAST_DURATION_DEFAULT_MS
}

export function priority(notice: Pick<Notice, 'kind' | 'persistent'>): number {
  if (notice.persistent) return 3
  if (isImportantKind(notice.kind)) return 2
  return notice.kind === 'progress' ? 0 : 1
}

// 仅由视口渲染层掌控展示时长；被更高优先级提示临时打断的后台进度项会保留在池中，
// 并可在后台继续推进，待高优提示关闭后以最新状态恢复展示。
export function createToastCenter() {
  const listeners = new Set<() => void>()
  const entries = new Map<string, ToastEntry>()
  let sequence = 0
  let visible: ToastEntry | null = null

  function publish() {
    let next: ToastEntry | null = null
    for (const entry of entries.values()) {
      if (!next || priority(entry) > priority(next)) {
        next = entry
      }
    }
    if (visible === next) return
    visible = next
    listeners.forEach(notify => notify())
  }

  function put(key: string, notice: Notice): ToastEntry {
    const prev = entries.get(key)
    const fromProgress = prev?.kind === 'progress'
    const instance = fromProgress ? prev.instance : ++sequence
    const entry: ToastEntry = {
      ...notice,
      progress: normalizeProgress(notice.progress),
      key,
      instance,
      fromProgress,
    }
    entries.set(key, entry)
    publish()
    return entry
  }

  function clear(key: string) {
    if (entries.delete(key)) publish()
  }

  function dismiss(entry: ToastEntry) {
    if (entries.get(entry.key) !== entry) return
    clear(entry.key)
    entry.onDismiss?.()
  }

  function show(message: string, kind: Exclude<NoticeKind, 'progress'> = 'info'): ToastEntry {
    const key = `message:${kind}:${message}`
    const existing = entries.get(key)
    if (existing) return existing
    return put(key, { message, kind })
  }

  return {
    show,
    put,
    clear,
    dismiss,
    snapshot: () => visible,
    size: () => entries.size,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
  }
}

export type ToastCenter = ReturnType<typeof createToastCenter>
