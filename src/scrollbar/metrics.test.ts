import { describe, expect, it } from 'vitest'
import {
  SCROLL_EDGE_GAP,
  SCROLL_EDGE_INSET,
  SCROLL_MIN_THUMB_SIZE,
  SCROLL_THUMB_THICKNESS,
  computeThumbDragScroll,
  intersectRects,
  measureScrollMetrics,
  sameScrollMetrics,
  sameScrollRect,
  thumbTravelSize,
} from './metrics'

describe('无轨悬浮滚动条几何度量内核', () => {
  it('内容未溢出时双轴均不显示滑块', () => {
    const metrics = measureScrollMetrics({
      clientWidth: 320,
      clientHeight: 200,
      scrollWidth: 320,
      scrollHeight: 200,
      scrollLeft: 0,
      scrollTop: 0,
    })
    expect(metrics.canY).toBe(false)
    expect(metrics.canX).toBe(false)
    expect(metrics.yHeight).toBe(0)
    expect(metrics.xWidth).toBe(0)
    expect(metrics.cornerReserve).toBe(0)
  })

  it('单轴溢出时按视口比例计算滑块长度，并对齐首尾端点', () => {
    const atTop = measureScrollMetrics({
      clientWidth: 300,
      clientHeight: 200,
      scrollWidth: 300,
      scrollHeight: 600,
      scrollLeft: 0,
      scrollTop: 0,
    })
    const atBottom = measureScrollMetrics({
      clientWidth: 300,
      clientHeight: 200,
      scrollWidth: 300,
      scrollHeight: 600,
      scrollLeft: 0,
      scrollTop: 400,
    })
    expect(atTop.canY).toBe(true)
    expect(atTop.canX).toBe(false)
    expect(atTop.yTop).toBe(SCROLL_EDGE_INSET)
    expect(atTop.yHeight).toBeGreaterThanOrEqual(SCROLL_MIN_THUMB_SIZE)
    expect(Math.round(atBottom.yTop + atBottom.yHeight)).toBe(200 - SCROLL_EDGE_INSET)
  })

  it('双轴同时溢出时自动预留右下角交汇间距，避免横竖滑块重叠', () => {
    const metrics = measureScrollMetrics({
      clientWidth: 260,
      clientHeight: 160,
      scrollWidth: 800,
      scrollHeight: 800,
      scrollLeft: 540,
      scrollTop: 640,
    })
    const expectedReserve = SCROLL_THUMB_THICKNESS + SCROLL_EDGE_GAP
    expect(metrics.canY).toBe(true)
    expect(metrics.canX).toBe(true)
    expect(metrics.cornerReserve).toBe(expectedReserve)
    expect(Math.round(metrics.yTop + metrics.yHeight)).toBe(160 - SCROLL_EDGE_INSET - expectedReserve)
    expect(Math.round(metrics.xLeft + metrics.xWidth)).toBe(260 - SCROLL_EDGE_INSET - expectedReserve)
  })

  it('超长内容按最小滑块长度保底且支持自定义 trackHeight', () => {
    const metrics = measureScrollMetrics({
      clientWidth: 300,
      clientHeight: 240,
      scrollWidth: 300,
      scrollHeight: 20000,
      scrollLeft: 0,
      scrollTop: 19760,
      trackHeight: 200,
    })
    expect(metrics.canY).toBe(true)
    expect(metrics.yHeight).toBe(SCROLL_MIN_THUMB_SIZE)
    expect(Math.round(metrics.yTop + metrics.yHeight)).toBe(200 - SCROLL_EDGE_INSET)
  })

  it('computeThumbDragScroll 线性映射指针位移并夹紧在合法滚动区间', () => {
    const travel = thumbTravelSize({ trackSize: 200, thumbSize: 40 })
    expect(travel).toBe(200 - SCROLL_EDGE_INSET * 2 - 40)

    expect(
      computeThumbDragScroll({
        startScroll: 100,
        pointerDelta: 0,
        maxScroll: 500,
        maxThumbTravel: travel,
      }),
    ).toBe(100)

    expect(
      computeThumbDragScroll({
        startScroll: 0,
        pointerDelta: travel,
        maxScroll: 500,
        maxThumbTravel: travel,
      }),
    ).toBe(500)

    expect(
      computeThumbDragScroll({
        startScroll: 100,
        pointerDelta: -9999,
        maxScroll: 500,
        maxThumbTravel: travel,
      }),
    ).toBe(0)

    expect(
      computeThumbDragScroll({
        startScroll: 100,
        pointerDelta: 9999,
        maxScroll: 500,
        maxThumbTravel: travel,
      }),
    ).toBe(500)
  })

  it('intersectRects 与相等比较正确处理重叠与相离矩形', () => {
    const overlap = intersectRects(
      { top: 10, left: 20, width: 100, height: 80 },
      { top: 40, left: 50, width: 100, height: 80 },
    )
    expect(overlap).toEqual({ top: 40, left: 50, width: 70, height: 50 })

    const disjoint = intersectRects(
      { top: 0, left: 0, width: 50, height: 50 },
      { top: 80, left: 80, width: 50, height: 50 },
    )
    expect(disjoint.width).toBe(0)
    expect(disjoint.height).toBe(0)

    expect(sameScrollRect(overlap, { top: 40.2, left: 49.8, width: 70.1, height: 49.9 })).toBe(true)
    const m = measureScrollMetrics({
      clientWidth: 200,
      clientHeight: 150,
      scrollWidth: 200,
      scrollHeight: 500,
      scrollLeft: 0,
      scrollTop: 50,
    })
    expect(sameScrollMetrics(m, { ...m, yTop: m.yTop + 0.1 })).toBe(true)
  })
})
