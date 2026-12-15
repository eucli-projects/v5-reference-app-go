import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WALLPAPER_VIEW,
  WALLPAPER_MAX_SCALE,
  WALLPAPER_MIN_SCALE,
  applyWallpaperPanDrag,
  applyWallpaperWheelZoom,
  createWallpaperRelPath,
  defaultWallpaperSettings,
  isWallpaperRelPath,
  normalizeWallpaperSettings,
  normalizeWallpaperSurface,
  resolveActiveWallpaper,
  wallpaperVeilAlpha,
  wallpaperViewsEqual,
} from './model'
import { BUILTIN_WALLPAPER_ASSETS, resolveBuiltinWallpaperSrc } from './presets'

describe('多预设可调视角壁纸系统', () => {
  it('默认配置携带内置壁纸预设，且默认关闭以保持纯净白板首屏', () => {
    const defaults = defaultWallpaperSettings()
    expect(defaults.enabled).toBe(false)
    expect(defaults.presets.length).toBe(BUILTIN_WALLPAPER_ASSETS.length)
    expect(resolveActiveWallpaper(defaults)).toBeNull()
    for (const asset of BUILTIN_WALLPAPER_ASSETS) {
      expect(resolveBuiltinWallpaperSrc(asset.id)).toMatch(/^data:image\/svg\+xml;charset=utf-8,/)
    }
  })

  it('严格校验壁纸相对路径，拦截目录穿越与非法后缀，并保留合法上传与已调视角', () => {
    expect(isWallpaperRelPath(createWallpaperRelPath('abc_123', 'webp'))).toBe(true)
    expect(isWallpaperRelPath('../secret.png')).toBe(false)
    expect(isWallpaperRelPath('wallpapers/bad id.png')).toBe(false)
    expect(isWallpaperRelPath('wallpapers/evil.svg')).toBe(false)
    expect(isWallpaperRelPath('other/a.png')).toBe(false)

    const normalized = normalizeWallpaperSettings({
      enabled: true,
      activeId: 'wp-custom-1',
      presets: [
        {
          id: 'builtin-misty-peaks',
          kind: 'builtin',
          builtinId: 'builtin-misty-peaks',
          view: { x: 25, y: 75, scale: 1.8 },
        },
        {
          id: 'wp-custom-1',
          name: '海边黄昏',
          kind: 'file',
          relPath: 'wallpapers/wp-custom-1.webp',
          view: { x: 40, y: 60, scale: 2.2 },
        },
        {
          id: 'bad-path',
          kind: 'file',
          relPath: '../hack.png',
          view: { x: 50, y: 50, scale: 1 },
        },
      ],
      surface: { veilOpacity: 150, veilBlur: -4, topbarOpacity: 60, topbarBlur: 12 },
    })

    expect(normalized.enabled).toBe(true)
    expect(normalized.activeId).toBe('wp-custom-1')
    expect(normalized.presets.some(item => item.id === 'bad-path')).toBe(false)
    const misty = normalized.presets.find(item => item.id === 'builtin-misty-peaks')
    expect(misty?.view).toEqual({ x: 25, y: 75, scale: 1.8 })
    expect(normalized.surface).toEqual({ veilOpacity: 96, veilBlur: 0, topbarOpacity: 60, topbarBlur: 12 })
    expect(resolveActiveWallpaper(normalized)?.id).toBe('wp-custom-1')
  })

  it('拖拽平移与滚轮缩放严格夹紧在合法视角区间内', () => {
    const panned = applyWallpaperPanDrag({
      startView: { x: 50, y: 50, scale: 2 },
      deltaX: 100,
      deltaY: -100,
      viewportWidth: 400,
      viewportHeight: 400,
    })
    expect(panned.x).toBeCloseTo(37.5, 5)
    expect(panned.y).toBeCloseTo(62.5, 5)
    expect(panned.scale).toBe(2)

    const clampedEdge = applyWallpaperPanDrag({
      startView: DEFAULT_WALLPAPER_VIEW,
      deltaX: 9999,
      deltaY: -9999,
      viewportWidth: 400,
      viewportHeight: 400,
    })
    expect(clampedEdge.x).toBe(0)
    expect(clampedEdge.y).toBe(100)

    const zoomedIn = applyWallpaperWheelZoom(DEFAULT_WALLPAPER_VIEW, -800)
    expect(zoomedIn.scale).toBeGreaterThan(WALLPAPER_MIN_SCALE)
    expect(zoomedIn.scale).toBeLessThanOrEqual(WALLPAPER_MAX_SCALE)

    const zoomedOut = applyWallpaperWheelZoom(DEFAULT_WALLPAPER_VIEW, 8000)
    expect(zoomedOut.scale).toBe(WALLPAPER_MIN_SCALE)
    expect(wallpaperViewsEqual(DEFAULT_WALLPAPER_VIEW, zoomedOut)).toBe(true)

    expect(wallpaperVeilAlpha(0, 8)).toBe(0.01)
    expect(wallpaperVeilAlpha(0, 0)).toBe(0)
    expect(normalizeWallpaperSurface(null).veilOpacity).toBe(78)
  })
})
