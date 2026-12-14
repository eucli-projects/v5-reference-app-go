import * as React from 'react'
import { createPortal } from 'react-dom'
import { overlayScrollbarController } from './controller'
import { SCROLL_EDGE_GAP, SCROLL_THUMB_THICKNESS, type ScrollAxis } from './metrics'

const FADE_ANIMATIONS = new Set(['reference-scrollbar-fade-a', 'reference-scrollbar-fade-b'])

export function OverlayScrollbarViewport() {
  const state = React.useSyncExternalStore(
    overlayScrollbarController.subscribe,
    overlayScrollbarController.snapshot,
  )

  if (!state || typeof document === 'undefined') return null

  const { targetId, rect, metrics, pinned, draggingAxis, fadeParity } = state
  if (!metrics.canY && !metrics.canX) return null

  const stateClass =
    draggingAxis !== null
      ? 'reference-scrollbar-dragging'
      : pinned
        ? 'reference-scrollbar-pinned'
        : fadeParity === 0
          ? 'reference-scrollbar-fade-a'
          : 'reference-scrollbar-fade-b'

  const handlePointerDown = (axis: ScrollAxis, event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const clientPos = axis === 'y' ? event.clientY : event.clientX
    if (!overlayScrollbarController.beginDrag(axis, event.pointerId, clientPos)) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handlePointerMove = (axis: ScrollAxis, event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingAxis !== axis) return
    event.preventDefault()
    overlayScrollbarController.moveDrag(event.pointerId, axis === 'y' ? event.clientY : event.clientX)
  }

  const handlePointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (draggingAxis === null) return
    event.preventDefault()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    const inside = overlayScrollbarController.containsPoint(event.clientX, event.clientY)
    overlayScrollbarController.endDrag(event.pointerId, inside)
  }

  const handleAnimationEnd = (event: React.AnimationEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return
    if (FADE_ANIMATIONS.has(event.animationName)) {
      overlayScrollbarController.onFadeComplete(targetId, fadeParity)
    }
  }

  return createPortal(
    <div
      className={`reference-scrollbar-viewport ${stateClass}`}
      data-overlay-scrollbar-viewport="true"
      data-scrollbar-state={draggingAxis ? 'dragging' : pinned ? 'pinned' : 'fading'}
      style={{
        top: `${rect.top}px`,
        left: `${rect.left}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      }}
      onAnimationEnd={handleAnimationEnd}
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
          onPointerDown={event => handlePointerDown('y', event)}
          onPointerMove={event => handlePointerMove('y', event)}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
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
          onPointerDown={event => handlePointerDown('x', event)}
          onPointerMove={event => handlePointerMove('x', event)}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
        />
      ) : null}
    </div>,
    document.body,
  )
}
