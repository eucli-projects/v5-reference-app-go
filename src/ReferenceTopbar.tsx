import * as React from 'react'
import { IconBack, IconClose, IconMaximize, IconMinimize, IconSettings } from './components/Icons'
import type { TopbarOverrideBadge } from './launchOverrides'

type WindowControlActions = {
  minimize: () => Promise<void> | void
  toggleMaximize: () => Promise<void> | void
  closeToTray: () => Promise<void> | void
}

type ReferenceTopbarProps = {
  page: 'home' | 'settings'
  standalone: boolean
  overrideBadge: TopbarOverrideBadge | null
  onBack: () => void
  onOpenSettings: () => void
  onOpenOverrides: () => void
  onStartDragging: () => Promise<void> | void
  windowActions: WindowControlActions
}

function run(action: () => Promise<void> | void) {
  void Promise.resolve(action()).catch(() => {})
}

function WindowControls({ actions }: { actions: WindowControlActions }) {
  return (
    <div className="reference-window-controls" data-window-controls="true" aria-label="窗口控制">
      <button type="button" aria-label="最小化" onClick={() => run(actions.minimize)}>
        <IconMinimize />
      </button>
      <button type="button" aria-label="最大化或还原" onClick={() => run(actions.toggleMaximize)}>
        <IconMaximize />
      </button>
      <button
        type="button"
        className="reference-close-button"
        aria-label="关闭到托盘"
        onClick={() => run(actions.closeToTray)}
      >
        <IconClose />
      </button>
    </div>
  )
}

export function ReferenceTopbar(props: ReferenceTopbarProps) {
  const {
    page,
    standalone,
    overrideBadge,
    onBack,
    onOpenSettings,
    onOpenOverrides,
    onStartDragging,
    windowActions,
  } = props

  const onPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, textarea, select, [role="button"], [data-window-controls="true"]')) return
    run(onStartDragging)
  }, [onStartDragging])

  return (
    <header className="reference-topbar" data-area="topbar" onPointerDown={onPointerDown}>
      {page === 'settings' ? (
        <button type="button" className="reference-icon-button" onClick={onBack} aria-label="返回主页">
          <IconBack />
        </button>
      ) : null}

      <div className="reference-topbar-title" aria-live="polite">{page === 'settings' ? '设置' : ''}</div>
      <div className="reference-topbar-spacer" />

      {overrideBadge ? (
        <button
          type="button"
          className="reference-topbar-override-badge"
          data-launch-overrides-badge="true"
          data-launch-overrides-count={overrideBadge.count}
          title={overrideBadge.tooltip}
          aria-label={`查看当前 ${overrideBadge.count} 项非默认覆写`}
          onClick={onOpenOverrides}
        >
          {overrideBadge.label}
        </button>
      ) : null}

      {page === 'home' ? (
        <button type="button" className="reference-icon-button" onClick={onOpenSettings} aria-label="设置">
          <IconSettings />
        </button>
      ) : null}

      {standalone ? <WindowControls actions={windowActions} /> : null}
    </header>
  )
}
