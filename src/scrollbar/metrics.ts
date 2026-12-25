// 自绘无轨滚动条的纯函数几何度量与拖拽换算。
//
// 零 DOM 写入、零样式耦合，供两条渲染路径共用：
//   - 全局自动生效的 Portal 浮层滚动条（controller.ts / OverlayScrollbar.tsx）
//   - 可选显式包裹组件（ScrollArea.tsx）

export type ScrollAxis = 'x' | 'y'

export type ScrollRect = {
  top: number
  left: number
  width: number
  height: number
}

export type ScrollMeasureInput = {
  clientWidth: number
  clientHeight: number
  scrollWidth: number
  scrollHeight: number
  scrollLeft: number
  scrollTop: number
  trackWidth?: number
  trackHeight?: number
  allowX?: boolean
  allowY?: boolean
}

export type ScrollMetrics = {
  canY: boolean
  canX: boolean
  yTop: number
  yHeight: number
  xLeft: number
  xWidth: number
  maxY: number
  maxX: number
  cornerReserve: number
}

export const SCROLL_EDGE_INSET = 4
export const SCROLL_EDGE_GAP = 3
export const SCROLL_MIN_THUMB_SIZE = 32
export const SCROLL_THUMB_THICKNESS = 6
export const SCROLL_MIN_TRACK_SPAN = 16

export const EMPTY_SCROLL_METRICS: ScrollMetrics = {
  canY: false,
  canX: false,
  yTop: 0,
  yHeight: 0,
  xLeft: 0,
  xWidth: 0,
  maxY: 0,
  maxX: 0,
  cornerReserve: 0,
}

function safeNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function sameScrollMetrics(a: ScrollMetrics, b: ScrollMetrics): boolean {
  return (
    a.canY === b.canY &&
    a.canX === b.canX &&
    a.cornerReserve === b.cornerReserve &&
    Math.round(a.yTop) === Math.round(b.yTop) &&
    Math.round(a.yHeight) === Math.round(b.yHeight) &&
    Math.round(a.xLeft) === Math.round(b.xLeft) &&
    Math.round(a.xWidth) === Math.round(b.xWidth)
  )
}

export function sameScrollRect(a: ScrollRect | null, b: ScrollRect | null): boolean {
  if (!a || !b) return a === b
  return (
    Math.round(a.top) === Math.round(b.top) &&
    Math.round(a.left) === Math.round(b.left) &&
    Math.round(a.width) === Math.round(b.width) &&
    Math.round(a.height) === Math.round(b.height)
  )
}

export function intersectRects(a: ScrollRect, b: ScrollRect): ScrollRect {
  const top = Math.max(a.top, b.top)
  const left = Math.max(a.left, b.left)
  const right = Math.min(a.left + a.width, b.left + b.width)
  const bottom = Math.min(a.top + a.height, b.top + b.height)
  return {
    top,
    left,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  }
}

export function thumbTravelSize(args: {
  trackSize: number
  thumbSize: number
  cornerReserve?: number
}): number {
  const reserve = safeNonNegative(args.cornerReserve ?? 0)
  return Math.max(1, safeNonNegative(args.trackSize) - SCROLL_EDGE_INSET * 2 - reserve - safeNonNegative(args.thumbSize))
}

export function computeThumbDragScroll(args: {
  startScroll: number
  pointerDelta: number
  maxScroll: number
  maxThumbTravel: number
}): number {
  const maxScroll = safeNonNegative(args.maxScroll)
  if (maxScroll === 0) return 0
  const travel = Math.max(1, safeNonNegative(args.maxThumbTravel))
  const start = Number.isFinite(args.startScroll) ? args.startScroll : 0
  const delta = Number.isFinite(args.pointerDelta) ? args.pointerDelta : 0
  const next = start + (delta * maxScroll) / travel
  return Math.min(Math.max(next, 0), maxScroll)
}

function computeAxisThumb(args: {
  viewportSize: number
  contentSize: number
  scrollOffset: number
  trackRange: number
}): { offset: number; size: number } {
  const { viewportSize, contentSize, scrollOffset, trackRange } = args
  const maxScroll = Math.max(0, contentSize - viewportSize)
  if (maxScroll <= 1 || trackRange < SCROLL_MIN_TRACK_SPAN) {
    return { offset: SCROLL_EDGE_INSET, size: 0 }
  }
  const minSize = Math.min(SCROLL_MIN_THUMB_SIZE, trackRange)
  const proportional = (viewportSize / Math.max(contentSize, 1)) * trackRange
  const size = Math.min(trackRange, Math.max(minSize, proportional))
  const clampedScroll = Math.min(Math.max(scrollOffset, 0), maxScroll)
  const travel = Math.max(0, trackRange - size)
  const offset = SCROLL_EDGE_INSET + (travel > 0 ? (clampedScroll / maxScroll) * travel : 0)
  return { offset, size }
}

function measureAxisThumb(args: {
  enabled: boolean
  viewportSize: number
  contentSize: number
  scrollOffset: number
  trackRange: number
}): { offset: number; size: number } {
  if (!args.enabled) return { offset: SCROLL_EDGE_INSET, size: 0 }
  return computeAxisThumb({
    viewportSize: args.viewportSize,
    contentSize: args.contentSize,
    scrollOffset: safeNonNegative(args.scrollOffset),
    trackRange: args.trackRange,
  })
}

export function measureScrollMetrics(input: ScrollMeasureInput): ScrollMetrics {
  const clientWidth = safeNonNegative(input.clientWidth)
  const clientHeight = safeNonNegative(input.clientHeight)
  const scrollWidth = Math.max(clientWidth, safeNonNegative(input.scrollWidth))
  const scrollHeight = Math.max(clientHeight, safeNonNegative(input.scrollHeight))
  const trackWidth = safeNonNegative(input.trackWidth ?? clientWidth)
  const trackHeight = safeNonNegative(input.trackHeight ?? clientHeight)

  const maxY = input.allowY === false ? 0 : Math.max(0, scrollHeight - clientHeight)
  const maxX = input.allowX === false ? 0 : Math.max(0, scrollWidth - clientWidth)
  const rawYRange = Math.max(0, trackHeight - SCROLL_EDGE_INSET * 2)
  const rawXRange = Math.max(0, trackWidth - SCROLL_EDGE_INSET * 2)

  const preliminaryY = maxY > 1 && rawYRange >= SCROLL_MIN_TRACK_SPAN
  const preliminaryX = maxX > 1 && rawXRange >= SCROLL_MIN_TRACK_SPAN
  const cornerReserve = preliminaryY && preliminaryX ? SCROLL_THUMB_THICKNESS + SCROLL_EDGE_GAP : 0

  const yRange = Math.max(0, rawYRange - cornerReserve)
  const xRange = Math.max(0, rawXRange - cornerReserve)
  const canY = preliminaryY && yRange >= SCROLL_MIN_TRACK_SPAN
  const canX = preliminaryX && xRange >= SCROLL_MIN_TRACK_SPAN

  const yThumb = measureAxisThumb({
    enabled: canY,
    viewportSize: clientHeight,
    contentSize: scrollHeight,
    scrollOffset: input.scrollTop,
    trackRange: yRange,
  })
  const xThumb = measureAxisThumb({
    enabled: canX,
    viewportSize: clientWidth,
    contentSize: scrollWidth,
    scrollOffset: input.scrollLeft,
    trackRange: xRange,
  })

  return {
    canY,
    canX,
    yTop: yThumb.offset,
    yHeight: yThumb.size,
    xLeft: xThumb.offset,
    xWidth: xThumb.size,
    maxY: canY ? maxY : 0,
    maxX: canX ? maxX : 0,
    cornerReserve: canY && canX ? cornerReserve : 0,
  }
}
