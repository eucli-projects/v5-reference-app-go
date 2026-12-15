import * as React from 'react'
import { createPortal } from 'react-dom'
import { TracklessSlider } from '../components/TracklessSlider'
import { useWallpaperSrc } from './imageStore'
import {
  DEFAULT_WALLPAPER_VIEW,
  WALLPAPER_MAX_SCALE,
  WALLPAPER_MIN_SCALE,
  applyWallpaperPanDrag,
  applyWallpaperWheelZoom,
  clampWallpaperScale,
  wallpaperViewsEqual,
  type WallpaperPreset,
  type WallpaperView,
} from './model'

type DragState = {
  pointerId: number
  pointerX: number
  pointerY: number
  view: WallpaperView
}

type WallpaperViewEditorDialogProps = {
  preset: WallpaperPreset
  onSave: (view: WallpaperView) => void
  onClose: () => void
}

// 壁纸取景弹窗（拖拽平移 + 滚轮/滑杆缩放）：
// 零 MUI、零 useEffect；非 passive 滚轮监听与窗口比例跟踪均由 ref 回调托管。
export function WallpaperViewEditorDialog(props: WallpaperViewEditorDialogProps) {
  const { preset, onSave, onClose } = props
  const src = useWallpaperSrc(preset)
  const [view, setView] = React.useState<WallpaperView>(() => ({ ...preset.view }))
  const [dragging, setDragging] = React.useState(false)
  const [aspect, setAspect] = React.useState(() =>
    typeof window === 'undefined' ? 16 / 9 : window.innerWidth / Math.max(1, window.innerHeight),
  )

  const previewRef = React.useRef<HTMLDivElement | null>(null)
  const cleanupRef = React.useRef<(() => void) | null>(null)
  const dragRef = React.useRef<DragState | null>(null)

  const attachPreview = React.useCallback((node: HTMLDivElement | null) => {
    cleanupRef.current?.()
    cleanupRef.current = null
    previewRef.current = node
    if (!node) return

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      setView(current => applyWallpaperWheelZoom(current, event.deltaY))
    }
    const onResize = () => {
      setAspect(window.innerWidth / Math.max(1, window.innerHeight))
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('resize', onResize, { passive: true })
    cleanupRef.current = () => {
      node.removeEventListener('wheel', onWheel)
      window.removeEventListener('resize', onResize)
    }
  }, [])

  const beginDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = previewRef.current
    if (!el || event.button !== 0) return
    event.preventDefault()
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      // 某些自动化环境不支持 pointer capture
    }
    dragRef.current = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      view: { ...view },
    }
    setDragging(true)
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const el = previewRef.current
    if (!drag || !el || drag.pointerId !== event.pointerId) return
    setView(
      applyWallpaperPanDrag({
        startView: drag.view,
        deltaX: event.clientX - drag.pointerX,
        deltaY: event.clientY - drag.pointerY,
        viewportWidth: el.clientWidth,
        viewportHeight: el.clientHeight,
      }),
    )
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    setDragging(false)
    try {
      previewRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      // 忽略释放失败
    }
  }

  const zoomBy = (factor: number) => {
    setView(current => ({
      ...current,
      scale: clampWallpaperScale(current.scale * factor, current.scale),
    }))
  }

  const dirty = !wallpaperViewsEqual(preset.view, view)

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="reference-modal-backdrop"
      role="presentation"
      onClick={onClose}
      onKeyDown={event => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div
        className="reference-modal reference-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label="调整壁纸取景"
        data-wallpaper-editor="true"
        onClick={event => event.stopPropagation()}
      >
        <div className="reference-modal-head">
          <h3>调整取景 · {preset.name}</h3>
          <button
            type="button"
            className="reference-icon-button"
            aria-label="关闭取景弹窗"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div
          ref={attachPreview}
          className={`reference-wallpaper-editor-stage${dragging ? ' is-dragging' : ''}`}
          style={{ aspectRatio: String(aspect) }}
          data-wallpaper-editor-stage="true"
          onPointerDown={beginDrag}
          onPointerMove={moveDrag}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {src ? (
            <img
              className="reference-wallpaper-editor-img"
              src={src}
              alt="壁纸取景预览"
              draggable={false}
              style={{
                objectPosition: `${view.x}% ${view.y}%`,
                transform: `scale(${view.scale})`,
                transformOrigin: `${view.x}% ${view.y}%`,
              }}
            />
          ) : (
            <div className="reference-wallpaper-empty">壁纸图片加载中…</div>
          )}
        </div>

        <div className="reference-wallpaper-editor-controls">
          <div className="reference-wallpaper-editor-buttons">
            <button type="button" className="reference-btn" onClick={() => zoomBy(1 / 1.15)}>
              缩小
            </button>
            <button type="button" className="reference-btn" onClick={() => zoomBy(1.15)}>
              放大
            </button>
            <button
              type="button"
              className="reference-btn"
              onClick={() => setView({ ...DEFAULT_WALLPAPER_VIEW })}
            >
              重置视角
            </button>
            <span className="reference-muted reference-wallpaper-readout" data-wallpaper-readout="true">
              缩放 {view.scale.toFixed(2)}× · 位置 {Math.round(view.x)}% / {Math.round(view.y)}%
            </span>
          </div>

          <TracklessSlider
            label="缩放倍率"
            min={WALLPAPER_MIN_SCALE}
            max={WALLPAPER_MAX_SCALE}
            step={0.05}
            value={view.scale}
            formatValue={v => `${v.toFixed(2)}×`}
            onChange={nextScale =>
              setView(current => ({ ...current, scale: clampWallpaperScale(nextScale, current.scale) }))
            }
          />
        </div>

        <p className="reference-muted">拖拽平移画面，滚轮或滑动条调节缩放；保存后立即生效。</p>

        <div className="reference-modal-actions">
          <button type="button" className="reference-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="reference-btn is-primary"
            onClick={() => {
              onSave(view)
              onClose()
            }}
          >
            {dirty ? '保存取景' : '完成'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
