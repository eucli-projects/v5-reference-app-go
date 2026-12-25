import * as React from 'react'
import {
  EMPTY_SCROLL_METRICS,
  SCROLL_EDGE_GAP,
  SCROLL_THUMB_THICKNESS,
  computeThumbDragScroll,
  measureScrollMetrics,
  sameScrollMetrics,
  thumbTravelSize,
  type ScrollAxis,
  type ScrollMetrics,
} from './metrics'

type ScrollAreaProps = {
  children: React.ReactNode
  className?: string
  viewportClassName?: string
  ariaLabel?: string
  axis?: 'both' | 'y' | 'x'
  /** 不悬停时也保持淡色滑块常驻可见 */
  alwaysVisible?: boolean
  /** 仅横向滚动区域可将竖向滚轮映射为横向滚动 */
  wheelToHorizontal?: boolean
  /** 覆盖滑块纯色（缺省跟随主题色 --reference-scrollbar-thumb） */
  thumbColor?: string
  'data-demo-scroll'?: string
}

type DragState = {
  axis: ScrollAxis
  pointerId: number
  startPointer: number
  startScroll: number
  maxScroll: number
  maxThumbTravel: number
}

function resolveOverlayStateClass(args: {
  draggingAxis: ScrollAxis | null
  pinned: boolean
  fadeParity: 0 | 1 | null
}): string {
  if (args.draggingAxis !== null) return 'reference-scrollbar-dragging'
  if (args.pinned) return 'reference-scrollbar-pinned'
  if (args.fadeParity === 0) return 'reference-scrollbar-fade-a'
  if (args.fadeParity === 1) return 'reference-scrollbar-fade-b'
  return 'reference-scroll-area-hidden'
}

type ScrollAreaOverlayProps = {
  metrics: ScrollMetrics
  draggingAxis: ScrollAxis | null
  overlayStateClass: string
  onFadeEnd: (event: React.AnimationEvent<HTMLDivElement>) => void
  onBeginDrag: (axis: ScrollAxis, event: React.PointerEvent<HTMLDivElement>) => void
  onMoveDrag: (event: React.PointerEvent<HTMLDivElement>) => void
  onEndDrag: (event: React.PointerEvent<HTMLDivElement>) => void
}

function ScrollAreaOverlay(props: ScrollAreaOverlayProps) {
  const { metrics, draggingAxis, overlayStateClass, onFadeEnd, onBeginDrag, onMoveDrag, onEndDrag } = props
  if (!metrics.canY && !metrics.canX) return null
  return (
    <div
      className={`reference-scroll-area-overlay ${overlayStateClass}`}
      onAnimationEnd={onFadeEnd}
    >
      {metrics.canY ? (
        <div
          className={`reference-scrollbar-thumb reference-scrollbar-thumb-y${draggingAxis === 'y' ? ' is-dragging' : ''}`}
          role="scrollbar"
          aria-orientation="vertical"
          aria-label="纵向滚动条"
          data-scrollbar-thumb="y"
          style={{
            top: `${metrics.yTop}px`,
            right: `${SCROLL_EDGE_GAP}px`,
            width: `${SCROLL_THUMB_THICKNESS}px`,
            height: `${metrics.yHeight}px`,
          }}
          onPointerDown={event => onBeginDrag('y', event)}
          onPointerMove={onMoveDrag}
          onPointerUp={onEndDrag}
          onPointerCancel={onEndDrag}
        />
      ) : null}

      {metrics.canX ? (
        <div
          className={`reference-scrollbar-thumb reference-scrollbar-thumb-x${draggingAxis === 'x' ? ' is-dragging' : ''}`}
          role="scrollbar"
          aria-orientation="horizontal"
          aria-label="横向滚动条"
          data-scrollbar-thumb="x"
          style={{
            left: `${metrics.xLeft}px`,
            bottom: `${SCROLL_EDGE_GAP}px`,
            width: `${metrics.xWidth}px`,
            height: `${SCROLL_THUMB_THICKNESS}px`,
          }}
          onPointerDown={event => onBeginDrag('x', event)}
          onPointerMove={onMoveDrag}
          onPointerUp={onEndDrag}
          onPointerCancel={onEndDrag}
        />
      ) : null}
    </div>
  )
}

// 可选显式滚动容器：与全局自动悬浮滚动条共用 metrics 内核，
// 零 useEffect、零定时器；视口标记 data-scrollbar="managed" 以免与全局浮层重复绘制。
export function ScrollArea(props: ScrollAreaProps) {
  const {
    children,
    className,
    viewportClassName,
    ariaLabel,
    axis = 'both',
    alwaysVisible = false,
    wheelToHorizontal = false,
    thumbColor,
    'data-demo-scroll': demoScroll,
  } = props

  const allowY = axis !== 'x'
  const allowX = axis !== 'y'
  const viewportRef = React.useRef<HTMLDivElement | null>(null)
  const cleanupRef = React.useRef<(() => void) | null>(null)
  const dragRef = React.useRef<DragState | null>(null)

  const [metrics, setMetrics] = React.useState<ScrollMetrics>(EMPTY_SCROLL_METRICS)
  const [hovered, setHovered] = React.useState(false)
  const [draggingAxis, setDraggingAxis] = React.useState<ScrollAxis | null>(null)
  const [fadeParity, setFadeParity] = React.useState<0 | 1 | null>(null)

  const measure = React.useCallback(() => {
    const el = viewportRef.current
    if (!el) return
    const next = measureScrollMetrics({
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
      scrollWidth: el.scrollWidth,
      scrollHeight: el.scrollHeight,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
      allowX,
      allowY,
    })
    setMetrics(current => (sameScrollMetrics(current, next) ? current : next))
  }, [allowX, allowY])

  const attachViewport = React.useCallback((node: HTMLDivElement | null) => {
    cleanupRef.current?.()
    cleanupRef.current = null
    viewportRef.current = node
    if (!node) return

    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(node)
    if (node.firstElementChild instanceof HTMLElement) {
      observer?.observe(node.firstElementChild)
    }

    const onWheel = (event: WheelEvent) => {
      if (!wheelToHorizontal || axis !== 'x' || event.ctrlKey) return
      if (Math.abs(event.deltaX) > 0.01 || Math.abs(event.deltaY) < 0.01) return
      const prev = node.scrollLeft
      node.scrollLeft = prev + event.deltaY
      if (node.scrollLeft !== prev) {
        event.preventDefault()
        measure()
      }
    }

    if (wheelToHorizontal && axis === 'x') {
      node.addEventListener('wheel', onWheel, { passive: false })
    }

    cleanupRef.current = () => {
      observer?.disconnect()
      if (wheelToHorizontal && axis === 'x') {
        node.removeEventListener('wheel', onWheel)
      }
    }
  }, [axis, measure, wheelToHorizontal])

  const beginDrag = (dragAxis: ScrollAxis, event: React.PointerEvent<HTMLDivElement>) => {
    const el = viewportRef.current
    if (!el || event.button !== 0) return
    const maxScroll = dragAxis === 'y' ? metrics.maxY : metrics.maxX
    if (maxScroll <= 0) return
    event.preventDefault()
    event.stopPropagation()
    dragRef.current = {
      axis: dragAxis,
      pointerId: event.pointerId,
      startPointer: dragAxis === 'y' ? event.clientY : event.clientX,
      startScroll: dragAxis === 'y' ? el.scrollTop : el.scrollLeft,
      maxScroll,
      maxThumbTravel: thumbTravelSize({
        trackSize: dragAxis === 'y' ? el.clientHeight : el.clientWidth,
        thumbSize: dragAxis === 'y' ? metrics.yHeight : metrics.xWidth,
        cornerReserve: metrics.cornerReserve,
      }),
    }
    setDraggingAxis(dragAxis)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    const el = viewportRef.current
    if (!drag || !el || drag.pointerId !== event.pointerId) return
    event.preventDefault()
    const next = computeThumbDragScroll({
      startScroll: drag.startScroll,
      pointerDelta: (drag.axis === 'y' ? event.clientY : event.clientX) - drag.startPointer,
      maxScroll: drag.maxScroll,
      maxThumbTravel: drag.maxThumbTravel,
    })
    if (drag.axis === 'y') el.scrollTop = next
    else el.scrollLeft = next
    measure()
  }

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    setDraggingAxis(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handleScroll = React.useCallback(() => {
    measure()
    if (!hovered && !draggingAxis && !alwaysVisible) {
      setFadeParity(prev => (prev === 0 ? 1 : 0))
    }
  }, [alwaysVisible, draggingAxis, hovered, measure])

  const handleFadeEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (
      event.animationName === 'reference-scrollbar-fade-a' ||
      event.animationName === 'reference-scrollbar-fade-b'
    ) {
      setFadeParity(null)
    }
  }

  const overlayStateClass = resolveOverlayStateClass({
    draggingAxis,
    pinned: hovered || draggingAxis !== null || alwaysVisible,
    fadeParity,
  })
  const rootStyle = thumbColor
    ? ({ '--reference-scrollbar-thumb': thumbColor } as React.CSSProperties)
    : undefined

  return (
    <div
      className={`reference-scroll-area${className ? ` ${className}` : ''}`}
      style={rootStyle}
      data-scroll-area="true"
      onPointerEnter={() => {
        setHovered(true)
        setFadeParity(null)
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <div
        ref={attachViewport}
        className={`reference-scroll-area-viewport${viewportClassName ? ` ${viewportClassName}` : ''}`}
        aria-label={ariaLabel}
        data-scrollbar="managed"
        data-demo-scroll={demoScroll}
        style={{
          overflowY: allowY ? 'auto' : 'hidden',
          overflowX: allowX ? 'auto' : 'hidden',
        }}
        onScroll={handleScroll}
      >
        {children}
      </div>

      <ScrollAreaOverlay
        metrics={metrics}
        draggingAxis={draggingAxis}
        overlayStateClass={overlayStateClass}
        onFadeEnd={handleFadeEnd}
        onBeginDrag={beginDrag}
        onMoveDrag={moveDrag}
        onEndDrag={endDrag}
      />
    </div>
  )
}
