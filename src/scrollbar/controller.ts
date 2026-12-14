import {
  computeThumbDragScroll,
  intersectRects,
  measureScrollMetrics,
  sameScrollMetrics,
  sameScrollRect,
  thumbTravelSize,
  type ScrollAxis,
  type ScrollMetrics,
  type ScrollRect,
} from './metrics'

export type OverlayScrollbarState = {
  targetId: number
  rect: ScrollRect
  metrics: ScrollMetrics
  pinned: boolean
  draggingAxis: ScrollAxis | null
  fadeParity: 0 | 1
}

type ScrollableTarget = {
  el: HTMLElement
  allowX: boolean
  allowY: boolean
}

type DragSession = {
  axis: ScrollAxis
  pointerId: number
  startPointer: number
  startScroll: number
  maxScroll: number
  maxThumbTravel: number
}

const OPT_OUT_VALUES = new Set(['none', 'native', 'managed'])
const SCROLLABLE_OVERFLOW = new Set(['auto', 'scroll', 'overlay'])
const CLIPPING_OVERFLOW = new Set(['hidden', 'clip', 'auto', 'scroll', 'overlay'])

function isOptedOut(el: HTMLElement): boolean {
  const attr = el.getAttribute('data-scrollbar')
  if (attr && OPT_OUT_VALUES.has(attr)) return true
  return Boolean(el.closest('[data-scrollbar="native"], [data-overlay-scrollbar-viewport="true"]'))
}

function inspectScrollable(el: HTMLElement): ScrollableTarget | null {
  if (!el.isConnected || el === document.body || el === document.documentElement) return null
  if (isOptedOut(el)) return null
  const style = window.getComputedStyle(el)
  const allowY = SCROLLABLE_OVERFLOW.has(style.overflowY) && el.scrollHeight > el.clientHeight + 1
  const allowX = SCROLLABLE_OVERFLOW.has(style.overflowX) && el.scrollWidth > el.clientWidth + 1
  if (!allowY && !allowX) return null
  return { el, allowX, allowY }
}

function findScrollableTarget(start: EventTarget | null): ScrollableTarget | null {
  let node = start instanceof Element ? start : null
  while (node && node !== document.body && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      if (
        node.getAttribute('data-scrollbar') === 'managed' &&
        (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)
      ) {
        return null
      }
      const found = inspectScrollable(node)
      if (found) return found
    }
    node = node.parentElement
  }
  return null
}

function innerClientRect(el: HTMLElement): ScrollRect {
  const box = el.getBoundingClientRect()
  return {
    top: box.top + el.clientTop,
    left: box.left + el.clientLeft,
    width: el.clientWidth,
    height: el.clientHeight,
  }
}

function parsePixelInset(value: string): number {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function computeOverlayTrackRect(el: HTMLElement): ScrollRect {
  let rect = innerClientRect(el)
  let ancestor = el.parentElement
  while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
    const style = window.getComputedStyle(ancestor)
    if (CLIPPING_OVERFLOW.has(style.overflowX) || CLIPPING_OVERFLOW.has(style.overflowY)) {
      rect = intersectRects(rect, innerClientRect(ancestor))
    }
    ancestor = ancestor.parentElement
  }
  rect = intersectRects(rect, {
    top: 0,
    left: 0,
    width: window.innerWidth,
    height: window.innerHeight,
  })
  const style = window.getComputedStyle(el)
  const padTop = Math.min(parsePixelInset(style.scrollPaddingTop), Math.max(0, rect.height - 24))
  const padBottom = Math.min(parsePixelInset(style.scrollPaddingBottom), Math.max(0, rect.height - padTop - 24))
  const padLeft = Math.min(parsePixelInset(style.scrollPaddingLeft), Math.max(0, rect.width - 24))
  const padRight = Math.min(parsePixelInset(style.scrollPaddingRight), Math.max(0, rect.width - padLeft - 24))
  return {
    top: rect.top + padTop,
    left: rect.left + padLeft,
    width: Math.max(0, rect.width - padLeft - padRight),
    height: Math.max(0, rect.height - padTop - padBottom),
  }
}

function createOverlayScrollbarController() {
  const listeners = new Set<() => void>()
  let installed = false
  let targetSeq = 0
  let activeEl: HTMLElement | null = null
  let activeTargetId = 0
  let activeAllowX = false
  let activeAllowY = false
  let pinned = false
  let fadeParity: 0 | 1 = 0
  let drag: DragSession | null = null
  let current: OverlayScrollbarState | null = null
  let observer: ResizeObserver | null = null

  function emit(next: OverlayScrollbarState | null) {
    if (
      current &&
      next &&
      current.targetId === next.targetId &&
      current.pinned === next.pinned &&
      current.draggingAxis === next.draggingAxis &&
      current.fadeParity === next.fadeParity &&
      sameScrollRect(current.rect, next.rect) &&
      sameScrollMetrics(current.metrics, next.metrics)
    ) {
      return
    }
    if (current === null && next === null) return
    current = next
    listeners.forEach(notify => notify())
  }

  function disconnectObserver() {
    observer?.disconnect()
    observer = null
  }

  function clearActive() {
    disconnectObserver()
    activeEl = null
    activeAllowX = false
    activeAllowY = false
    pinned = false
    drag = null
    emit(null)
  }

  function refreshActive() {
    if (!activeEl || !activeEl.isConnected) {
      clearActive()
      return
    }
    const rect = computeOverlayTrackRect(activeEl)
    const metrics = measureScrollMetrics({
      clientWidth: activeEl.clientWidth,
      clientHeight: activeEl.clientHeight,
      scrollWidth: activeEl.scrollWidth,
      scrollHeight: activeEl.scrollHeight,
      scrollLeft: activeEl.scrollLeft,
      scrollTop: activeEl.scrollTop,
      trackWidth: rect.width,
      trackHeight: rect.height,
      allowX: activeAllowX,
      allowY: activeAllowY,
    })
    if (!metrics.canY && !metrics.canX) {
      clearActive()
      return
    }
    emit({
      targetId: activeTargetId,
      rect,
      metrics,
      pinned,
      draggingAxis: drag?.axis ?? null,
      fadeParity,
    })
  }

  function observeTarget(el: HTMLElement) {
    disconnectObserver()
    if (typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(() => refreshActive())
    observer.observe(el)
    if (el.firstElementChild instanceof HTMLElement) {
      observer.observe(el.firstElementChild)
    }
  }

  function activate(target: ScrollableTarget, nextPinned: boolean, restartFade: boolean) {
    const changed = activeEl !== target.el
    activeEl = target.el
    activeAllowX = target.allowX
    activeAllowY = target.allowY
    if (changed) {
      activeTargetId = ++targetSeq
      observeTarget(target.el)
    }
    pinned = nextPinned
    if (!nextPinned && restartFade) {
      fadeParity = fadeParity === 0 ? 1 : 0
    }
    refreshActive()
  }

  function unpin() {
    if (!activeEl || drag) return
    if (!pinned) return
    pinned = false
    fadeParity = fadeParity === 0 ? 1 : 0
    refreshActive()
  }

  function onDocumentScroll(event: Event) {
    if (!(event.target instanceof HTMLElement)) return
    const target = inspectScrollable(event.target)
    if (!target) {
      if (activeEl) refreshActive()
      return
    }
    const keepPinned = Boolean(drag) || (activeEl === target.el && pinned)
    activate(target, keepPinned, !keepPinned)
  }

  function onDocumentPointerMove(event: PointerEvent) {
    if (drag) return
    if (event.target instanceof Element && event.target.closest('[data-overlay-scrollbar-viewport="true"]')) {
      return
    }
    const target = findScrollableTarget(event.target)
    if (target) {
      activate(target, true, false)
      return
    }
    unpin()
  }

  function onDocumentPointerDown(event: PointerEvent) {
    if (drag) return
    if (event.target instanceof Element && event.target.closest('[data-overlay-scrollbar-viewport="true"]')) {
      return
    }
    if (activeEl && !activeEl.isConnected) clearActive()
  }

  function onWindowBlur() {
    if (!drag) unpin()
  }

  function onWindowResize() {
    if (activeEl) refreshActive()
  }

  function install(): () => void {
    if (installed || typeof document === 'undefined' || typeof window === 'undefined') {
      return () => {}
    }
    installed = true
    document.addEventListener('scroll', onDocumentScroll, { capture: true, passive: true })
    document.addEventListener('pointermove', onDocumentPointerMove, { passive: true })
    document.addEventListener('pointerdown', onDocumentPointerDown, { capture: true, passive: true })
    document.addEventListener('pointerleave', onWindowBlur, { passive: true })
    window.addEventListener('blur', onWindowBlur)
    window.addEventListener('resize', onWindowResize, { passive: true })
    return () => {
      if (!installed) return
      installed = false
      document.removeEventListener('scroll', onDocumentScroll, true)
      document.removeEventListener('pointermove', onDocumentPointerMove)
      document.removeEventListener('pointerdown', onDocumentPointerDown, true)
      document.removeEventListener('pointerleave', onWindowBlur)
      window.removeEventListener('blur', onWindowBlur)
      window.removeEventListener('resize', onWindowResize)
      clearActive()
    }
  }

  function beginDrag(axis: ScrollAxis, pointerId: number, clientPos: number): boolean {
    if (!activeEl || !current) return false
    const maxScroll = axis === 'y' ? current.metrics.maxY : current.metrics.maxX
    if (maxScroll <= 0) return false
    const trackSize = axis === 'y' ? current.rect.height : current.rect.width
    const thumbSize = axis === 'y' ? current.metrics.yHeight : current.metrics.xWidth
    drag = {
      axis,
      pointerId,
      startPointer: clientPos,
      startScroll: axis === 'y' ? activeEl.scrollTop : activeEl.scrollLeft,
      maxScroll,
      maxThumbTravel: thumbTravelSize({
        trackSize,
        thumbSize,
        cornerReserve: current.metrics.cornerReserve,
      }),
    }
    pinned = true
    refreshActive()
    return true
  }

  function moveDrag(pointerId: number, clientPos: number) {
    if (!drag || !activeEl || drag.pointerId !== pointerId) return
    const nextScroll = computeThumbDragScroll({
      startScroll: drag.startScroll,
      pointerDelta: clientPos - drag.startPointer,
      maxScroll: drag.maxScroll,
      maxThumbTravel: drag.maxThumbTravel,
    })
    if (drag.axis === 'y') activeEl.scrollTop = nextScroll
    else activeEl.scrollLeft = nextScroll
    refreshActive()
  }

  function endDrag(pointerId: number, pointerInsideHost: boolean) {
    if (!drag || drag.pointerId !== pointerId) return
    drag = null
    if (!pointerInsideHost) {
      pinned = false
      fadeParity = fadeParity === 0 ? 1 : 0
    }
    refreshActive()
  }

  function onFadeComplete(expectedTargetId: number, expectedParity: 0 | 1) {
    if (drag || pinned) return
    if (activeTargetId !== expectedTargetId || fadeParity !== expectedParity) return
    clearActive()
  }

  function containsPoint(clientX: number, clientY: number): boolean {
    if (!activeEl || !activeEl.isConnected) return false
    const rect = activeEl.getBoundingClientRect()
    return clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
  }

  return {
    install,
    beginDrag,
    moveDrag,
    endDrag,
    onFadeComplete,
    containsPoint,
    snapshot: () => current,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => {
        listeners.delete(notify)
      }
    },
  }
}

export const overlayScrollbarController = createOverlayScrollbarController()

export function installOverlayScrollbar(): () => void {
  return overlayScrollbarController.install()
}
