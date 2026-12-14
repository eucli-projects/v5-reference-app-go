import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  createToastCenter,
  duration,
  isImportantKind,
  type Notice,
  type ToastCenter,
  type ToastEntry,
} from './center'

const FeedbackContext = React.createContext<ToastCenter | null>(null)

const PROGRESS_RADIUS = 6.5
const PROGRESS_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RADIUS

const AUTO_DISMISS_ANIMATIONS = new Set([
  'reference-toast-life',
  'reference-toast-life-reduced',
  'reference-toast-settle',
])

export function ToastProvider({ children }: React.PropsWithChildren) {
  const [center] = React.useState(createToastCenter)
  return <FeedbackContext.Provider value={center}>{children}</FeedbackContext.Provider>
}

export function useToast(): ToastCenter {
  const center = React.useContext(FeedbackContext)
  if (!center) throw new Error('ToastProvider 未挂载')
  return center
}

function preventFocusSteal(event: React.MouseEvent<HTMLButtonElement>) {
  event.preventDefault()
}

function ToastIcon({ notice }: { notice: Notice }) {
  if (notice.kind === 'progress') {
    const progress = notice.progress
    const determinate = Boolean(progress && progress.completed > 0)
    const ratio = determinate && progress ? progress.completed / progress.total : 0
    const dashOffset = PROGRESS_CIRCUMFERENCE * (1 - ratio)
    return (
      <span className="reference-toast-icon reference-toast-icon-progress" aria-hidden="true">
        <svg
          viewBox="0 0 18 18"
          width="17"
          height="17"
          className={determinate ? 'reference-toast-ring' : 'reference-toast-ring reference-toast-ring-spin'}
        >
          <circle
            className="reference-toast-ring-track"
            cx="9"
            cy="9"
            r={PROGRESS_RADIUS}
            fill="none"
            strokeWidth="2.2"
          />
          <circle
            className="reference-toast-ring-fill"
            cx="9"
            cy="9"
            r={PROGRESS_RADIUS}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray={determinate ? `${PROGRESS_CIRCUMFERENCE}` : '14 28'}
            strokeDashoffset={determinate ? `${dashOffset}` : '0'}
          />
        </svg>
      </span>
    )
  }

  if (notice.kind === 'success') {
    return (
      <span className="reference-toast-icon reference-toast-icon-success" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="17" height="17">
          <path
            fill="currentColor"
            d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm-1.1 14.3-3.7-3.7 1.4-1.4 2.3 2.3 4.8-4.8 1.4 1.4-6.2 6.2Z"
          />
        </svg>
      </span>
    )
  }

  if (notice.kind === 'warning' || notice.kind === 'error') {
    return (
      <span className={`reference-toast-icon reference-toast-icon-${notice.kind}`} aria-hidden="true">
        <svg viewBox="0 0 24 24" width="17" height="17">
          <path
            fill="currentColor"
            d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm1 14.5h-2v-2h2v2Zm0-4h-2V7h2v5.5Z"
          />
        </svg>
      </span>
    )
  }

  return (
    <span className="reference-toast-icon reference-toast-icon-info" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="17" height="17">
        <path
          fill="currentColor"
          d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm1 15h-2v-6h2v6Zm0-8h-2V7h2v2Z"
        />
      </svg>
    </span>
  )
}

function ToastBubble({ item, dismiss }: { item: ToastEntry; dismiss: () => void }) {
  const durationMs = duration(item)
  const important = isImportantKind(item.kind)
  const hasActions = Boolean(item.actions?.length)
  const interactive = important || Boolean(item.persistent) || hasActions
  const closable = important || Boolean(item.persistent)

  const phaseClass =
    durationMs === null
      ? 'reference-toast-static'
      : item.fromProgress
        ? 'reference-toast-settle'
        : 'reference-toast-timed'

  const style =
    durationMs !== null
      ? ({ '--reference-toast-duration': `${durationMs}ms` } as React.CSSProperties)
      : undefined

  const handleAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (AUTO_DISMISS_ANIMATIONS.has(event.animationName)) {
      dismiss()
    }
  }

  return (
    <div
      className={`reference-toast reference-toast-${item.kind} ${phaseClass}${interactive ? ' reference-toast-interactive' : ''}`}
      style={style}
      data-toast={item.key.split(':')[0]}
      data-toast-key={item.key}
      data-kind={item.kind}
      data-persistent={String(Boolean(item.persistent))}
      data-toast-instance={String(item.instance)}
      onAnimationEnd={handleAnimationEnd}
    >
      <ToastIcon notice={item} />

      <span
        className="reference-toast-text"
        role={important ? 'alert' : 'status'}
        aria-live={important ? 'assertive' : 'polite'}
        aria-atomic="true"
      >
        {item.message}
        {item.progress ? (
          <span className="reference-toast-progress-count">
            {item.progress.completed} / {item.progress.total}
          </span>
        ) : null}
      </span>

      {item.actions?.map(action => (
        <button
          key={action.label}
          type="button"
          className="reference-toast-action"
          onMouseDown={preventFocusSteal}
          onClick={event => {
            event.stopPropagation()
            action.run()
          }}
        >
          {action.label}
        </button>
      ))}

      {closable ? (
        <button
          type="button"
          className="reference-toast-close"
          aria-label="关闭提示"
          onMouseDown={preventFocusSteal}
          onClick={event => {
            event.stopPropagation()
            dismiss()
          }}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14">
            <path
              fill="currentColor"
              d="M18.3 5.7a1 1 0 0 0-1.4 0L12 10.6 7.1 5.7a1 1 0 1 0-1.4 1.4l4.9 4.9-4.9 4.9a1 1 0 1 0 1.4 1.4l4.9-4.9 4.9 4.9a1 1 0 0 0 1.4-1.4L13.4 12l4.9-4.9a1 1 0 0 0 0-1.4Z"
            />
          </svg>
        </button>
      ) : null}
    </div>
  )
}

export function ToastViewport({
  paused = false,
  override,
}: {
  paused?: boolean
  override?: ToastEntry
}) {
  const center = useToast()
  const queued = React.useSyncExternalStore(center.subscribe, center.snapshot)
  const item = override ?? queued
  if (!item || paused || typeof document === 'undefined') return null

  const handleDismiss = () => {
    if (override) {
      override.onDismiss?.()
      return
    }
    center.dismiss(item)
  }

  return createPortal(
    <div className="reference-toast-viewport" data-area="toast-viewport">
      <ToastBubble key={item.instance} item={item} dismiss={handleDismiss} />
    </div>,
    document.body,
  )
}
