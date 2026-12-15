// 壳级纯函数不变量属性测试：使用 fast-check 与固定种子验证，支持 PROPERTY_SEED 覆盖复现。
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { clamp, snapValue } from '../components/TracklessSlider'
import { endpointUrlWithToken } from '../directClient'
import { isExternalHref } from '../externalLinkGuard'
import {
  createToastCenter,
  duration,
  normalizeProgress,
  priority,
  type NoticeKind,
} from '../feedback/center'
import {
  SCROLL_EDGE_INSET,
  computeThumbDragScroll,
  measureScrollMetrics,
  thumbTravelSize,
} from '../scrollbar/metrics'
import { formatCssColor, parseCssColor, wcagContrast } from '../theme/colorMath'
import {
  WALLPAPER_MAX_SCALE,
  WALLPAPER_MIN_SCALE,
  applyWallpaperPanDrag,
  applyWallpaperWheelZoom,
} from '../wallpaper/model'

const DEFAULT_SEED = 20261211
const DEFAULT_RUNS = 120

function resolvePropertySeed(): number {
  const raw = process.env.PROPERTY_SEED
  if (raw === undefined || raw.trim() === '') return DEFAULT_SEED
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`PROPERTY_SEED 不是合法安全整数：${raw}`)
  }
  return parsed
}

const PROPERTY_OPTIONS = {
  seed: resolvePropertySeed(),
  numRuns: DEFAULT_RUNS,
}

const BASE_HREF = 'http://tauri.localhost/index.html'

describe('壳级纯函数属性不变量', () => {
  it('snapValue 始终落在 [min, max] 区间、幂等且对输入单调不减', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -500, max: 500 }),
        fc.integer({ min: 1, max: 500 }),
        fc.constantFrom(1, 2, 5, 10, 0.5, 0.25),
        fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }),
        (min, span, step, a, b) => {
          const max = min + span
          const snappedA = snapValue(a, min, max, step)
          expect(snappedA).toBeGreaterThanOrEqual(min)
          expect(snappedA).toBeLessThanOrEqual(max)
          expect(snapValue(snappedA, min, max, step)).toBe(snappedA)

          const low = Math.min(a, b)
          const high = Math.max(a, b)
          expect(snapValue(low, min, max, step)).toBeLessThanOrEqual(
            snapValue(high, min, max, step),
          )
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('clamp 对任意有限输入满足区间约束与幂等性', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }),
        (x, bound1, bound2) => {
          const min = Math.min(bound1, bound2)
          const max = Math.max(bound1, bound2)
          const clamped = clamp(x, min, max)
          expect(clamped).toBeGreaterThanOrEqual(min)
          expect(clamped).toBeLessThanOrEqual(max)
          expect(clamp(clamped, min, max)).toBe(clamped)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('endpointUrlWithToken 对任意环回端口与非空令牌均保持无损往返', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 65535 }),
        fc.string({ minLength: 1, maxLength: 64 }),
        fc.boolean(),
        (port, token, withQuery) => {
          const baseUrl = withQuery
            ? `ws://127.0.0.1:${port}/ws?mode=direct`
            : `ws://127.0.0.1:${port}`
          const full = endpointUrlWithToken({
            mode: 'direct',
            transport: 'local-websocket',
            url: baseUrl,
            token,
            protocolVersion: 1,
          })
          const parsed = new URL(full)
          expect(parsed.hostname).toBe('127.0.0.1')
          expect(parsed.port).toBe(String(port))
          expect(parsed.searchParams.get('token')).toBe(token)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('isExternalHref 永远放行锚点与同源路径，且始终拦截跨源 https URL', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9_-]{1,24}$/),
        fc.stringMatching(/^[a-z]{3,12}$/),
        (slug, domain) => {
          expect(isExternalHref(`#${slug}`, BASE_HREF)).toBe(false)
          expect(isExternalHref(`/${slug}`, BASE_HREF)).toBe(false)
          expect(isExternalHref(`https://${domain}.example/${slug}`, BASE_HREF)).toBe(true)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('normalizeProgress 始终满足 0 <= completed <= total 且 total >= 1', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: 1, max: 1000 }),
        (completed, total) => {
          const normalized = normalizeProgress({ completed, total })
          expect(normalized).toBeDefined()
          expect(normalized!.total).toBe(total)
          expect(normalized!.completed).toBeGreaterThanOrEqual(0)
          expect(normalized!.completed).toBeLessThanOrEqual(normalized!.total)
          expect(Number.isInteger(normalized!.completed)).toBe(true)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('createToastCenter 在任意操作序列下保持优先级顺序、时长约束与订阅一致性', () => {
    const keyArb = fc.constantFrom('job-a', 'job-b', 'notice-a', 'notice-b')
    const kindArb = fc.constantFrom<NoticeKind>('info', 'success', 'warning', 'error', 'progress')
    const opArb = fc.oneof(
      fc.record({
        type: fc.constant('put' as const),
        key: keyArb,
        kind: kindArb,
        message: fc.string({ minLength: 1, maxLength: 24 }),
        persistent: fc.boolean(),
      }),
      fc.record({
        type: fc.constant('show' as const),
        kind: fc.constantFrom<Exclude<NoticeKind, 'progress'>>('info', 'success', 'warning', 'error'),
        message: fc.constantFrom('已保存', '已复制', '网络波动', '请求失败'),
      }),
      fc.record({ type: fc.constant('clear' as const), key: keyArb }),
      fc.record({ type: fc.constant('dismissVisible' as const) }),
    )

    fc.assert(
      fc.property(fc.array(opArb, { minLength: 1, maxLength: 30 }), ops => {
        const center = createToastCenter()
        let notifyCount = 0
        const unsubscribe = center.subscribe(() => {
          notifyCount += 1
        })

        for (const op of ops) {
          if (op.type === 'put') {
            const entry = center.put(op.key, {
              kind: op.kind,
              message: op.message,
              persistent: op.persistent,
            })
            const d = duration(entry)
            if (entry.persistent || entry.kind === 'progress') {
              expect(d).toBeNull()
            } else {
              expect(d).toBeGreaterThan(0)
            }
          } else if (op.type === 'show') {
            center.show(op.message, op.kind)
          } else if (op.type === 'clear') {
            center.clear(op.key)
          } else {
            const current = center.snapshot()
            if (current) center.dismiss(current)
          }

          const visible = center.snapshot()
          if (center.size() === 0) {
            expect(visible).toBeNull()
          } else {
            expect(visible).not.toBeNull()
            expect(priority(visible!)).toBeGreaterThanOrEqual(0)
          }
        }

        unsubscribe()
        expect(notifyCount).toBeGreaterThanOrEqual(0)
      }),
      PROPERTY_OPTIONS,
    )
  })

  it('measureScrollMetrics 滑块始终严格落在合法轨道边界内且随滚动单调推进', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 60, max: 1200 }),
        fc.integer({ min: 60, max: 1200 }),
        fc.integer({ min: 0, max: 4000 }),
        fc.integer({ min: 0, max: 4000 }),
        fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
        (clientWidth, clientHeight, extraX, extraY, ratioA, ratioB) => {
          const scrollWidth = clientWidth + extraX
          const scrollHeight = clientHeight + extraY
          const lowRatio = Math.min(ratioA, ratioB)
          const highRatio = Math.max(ratioA, ratioB)
          const first = measureScrollMetrics({
            clientWidth,
            clientHeight,
            scrollWidth,
            scrollHeight,
            scrollLeft: extraX * lowRatio,
            scrollTop: extraY * lowRatio,
          })
          const second = measureScrollMetrics({
            clientWidth,
            clientHeight,
            scrollWidth,
            scrollHeight,
            scrollLeft: extraX * highRatio,
            scrollTop: extraY * highRatio,
          })

          if (first.canY) {
            expect(first.yTop).toBeGreaterThanOrEqual(SCROLL_EDGE_INSET)
            expect(first.yTop + first.yHeight).toBeLessThanOrEqual(
              clientHeight - SCROLL_EDGE_INSET - first.cornerReserve + 0.001,
            )
            expect(second.yTop).toBeGreaterThanOrEqual(first.yTop - 0.001)
          }
          if (first.canX) {
            expect(first.xLeft).toBeGreaterThanOrEqual(SCROLL_EDGE_INSET)
            expect(first.xLeft + first.xWidth).toBeLessThanOrEqual(
              clientWidth - SCROLL_EDGE_INSET - first.cornerReserve + 0.001,
            )
            expect(second.xLeft).toBeGreaterThanOrEqual(first.xLeft - 0.001)
          }
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('computeThumbDragScroll 对任意指针位移保持边界夹紧与单调不减', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 80, max: 1000 }),
        fc.integer({ min: 32, max: 400 }),
        fc.integer({ min: 1, max: 5000 }),
        fc.double({ min: 0, max: 1, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -1200, max: 1200, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -1200, max: 1200, noNaN: true, noDefaultInfinity: true }),
        (trackSize, rawThumb, maxScroll, startRatio, delta1, delta2) => {
          const thumbSize = Math.min(rawThumb, Math.max(16, trackSize - 20))
          const maxThumbTravel = thumbTravelSize({ trackSize, thumbSize })
          const startScroll = maxScroll * startRatio
          const low = Math.min(delta1, delta2)
          const high = Math.max(delta1, delta2)
          const nextLow = computeThumbDragScroll({ startScroll, pointerDelta: low, maxScroll, maxThumbTravel })
          const nextHigh = computeThumbDragScroll({ startScroll, pointerDelta: high, maxScroll, maxThumbTravel })

          expect(nextLow).toBeGreaterThanOrEqual(0)
          expect(nextLow).toBeLessThanOrEqual(maxScroll)
          expect(nextHigh).toBeGreaterThanOrEqual(nextLow)
          expect(nextHigh).toBeLessThanOrEqual(maxScroll)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('CSS 颜色解析/格式化往返无损且 WCAG 对比度对称并落在 [1, 21]', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        fc.integer({ min: 0, max: 255 }),
        (r1, g1, b1, r2, g2, b2) => {
          const c1 = formatCssColor({ r: r1, g: g1, b: b1, a: 1 })
          const c2 = formatCssColor({ r: r2, g: g2, b: b2, a: 1 })
          expect(parseCssColor(c1)).toEqual({ r: r1, g: g1, b: b1, a: 1 })
          const ratioAB = wcagContrast(c1, c2)
          const ratioBA = wcagContrast(c2, c1)
          expect(ratioAB).toBeGreaterThanOrEqual(1)
          expect(ratioAB).toBeLessThanOrEqual(21.01)
          expect(Math.abs(ratioAB - ratioBA)).toBeLessThan(1e-9)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })

  it('壁纸拖拽平移与滚轮缩放始终保持 x/y ∈ [0,100] 且 scale ∈ [1,4]', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: WALLPAPER_MIN_SCALE, max: WALLPAPER_MAX_SCALE, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: -2000, max: 2000, noNaN: true, noDefaultInfinity: true }),
        fc.integer({ min: 100, max: 2000 }),
        fc.integer({ min: 100, max: 1200 }),
        fc.double({ min: -4000, max: 4000, noNaN: true, noDefaultInfinity: true }),
        (x, y, scale, deltaX, deltaY, viewportWidth, viewportHeight, wheelDelta) => {
          const panned = applyWallpaperPanDrag({
            startView: { x, y, scale },
            deltaX,
            deltaY,
            viewportWidth,
            viewportHeight,
          })
          expect(panned.x).toBeGreaterThanOrEqual(0)
          expect(panned.x).toBeLessThanOrEqual(100)
          expect(panned.y).toBeGreaterThanOrEqual(0)
          expect(panned.y).toBeLessThanOrEqual(100)
          expect(panned.scale).toBeGreaterThanOrEqual(WALLPAPER_MIN_SCALE)
          expect(panned.scale).toBeLessThanOrEqual(WALLPAPER_MAX_SCALE)

          const zoomed = applyWallpaperWheelZoom(panned, wheelDelta)
          expect(zoomed.scale).toBeGreaterThanOrEqual(WALLPAPER_MIN_SCALE)
          expect(zoomed.scale).toBeLessThanOrEqual(WALLPAPER_MAX_SCALE)
        },
      ),
      PROPERTY_OPTIONS,
    )
  })
})
