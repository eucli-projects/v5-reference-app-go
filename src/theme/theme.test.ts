import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { assertSafeColorValue, formatCssColor, parseCssColor, wcagContrast } from './colorMath'
import { buildRootThemeCss, deriveThemeTokens, getThemeTokens } from './derive'
import {
  cloneColorThemeDraft,
  defaultColorThemeSettings,
  isColorThemePresetDirty,
  materializeColorThemePreset,
  normalizeColorThemePreset,
  normalizeColorThemeSettings,
  parseColorThemePresetImport,
  removeCustomColorThemePreset,
  resolveColorThemePreset,
  serializeColorThemePreset,
} from './model'
import { COLOR_THEME_BUILTIN_PRESETS, DEFAULT_COLOR_THEME_PRESET } from './presets'

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function collectCssFiles(dir: string): string[] {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectCssFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.css')) {
      results.push(full)
    }
  }
  return results.sort()
}

describe('集中式多预设颜色系统', () => {
  it('src 下全部 CSS 样式文件零硬编码色值（全部颜色经 src/theme/presets.ts 语义变量注入）', () => {
    const cssFiles = collectCssFiles(SRC_DIR)
    expect(cssFiles.length).toBeGreaterThanOrEqual(2)
    const findings: string[] = []
    for (const file of cssFiles) {
      const css = fs.readFileSync(file, 'utf8')
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
      const hardcoded = stripped.match(/#[0-9a-fA-F]{3,8}\b|rgba?\s*\(/g) ?? []
      for (const token of hardcoded) {
        findings.push(`${path.relative(SRC_DIR, file)}: ${token}`)
      }
    }
    expect(findings).toEqual([])
  })

  it('全部内置预设（含吸收的剪贴板经典配色）标识唯一且正文与代码块均满足 WCAG AA 对比度', () => {
    expect(DEFAULT_COLOR_THEME_PRESET.id).toBe('rose-pine-dawn')
    expect(COLOR_THEME_BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(17)
    const ids = new Set(COLOR_THEME_BUILTIN_PRESETS.map(item => item.id))
    const names = new Set(COLOR_THEME_BUILTIN_PRESETS.map(item => item.name))
    expect(ids.size).toBe(COLOR_THEME_BUILTIN_PRESETS.length)
    expect(names.size).toBe(COLOR_THEME_BUILTIN_PRESETS.length)
    for (const expectedId of [
      'catppuccin-latte',
      'rose-pine-dawn',
      'solarized-paper',
      'radix-graphite',
      'nord-night',
      'catppuccin-mocha',
      'everforest-moss',
      'gruvbox-ember',
      'dracula-neon',
      'kanagawa-wave',
    ]) {
      expect(ids.has(expectedId)).toBe(true)
    }
    for (const preset of COLOR_THEME_BUILTIN_PRESETS) {
      expect(parseCssColor(preset.baseColors.border)?.a).toBe(0)
      const normalized = normalizeColorThemePreset(preset, preset.id)
      const tokens = deriveThemeTokens(normalized.baseColors, normalized.mode)
      expect(parseCssColor(tokens.border)?.a).toBe(0)
      expect(parseCssColor(tokens.borderStrong)?.a).toBe(0)
      expect(wcagContrast(tokens.text, tokens.canvas)).toBeGreaterThanOrEqual(4.5)
      expect(wcagContrast(tokens.codeText, tokens.codeBg)).toBeGreaterThanOrEqual(4.5)
      expect(wcagContrast(tokens.textOnAccent, tokens.accent)).toBeGreaterThanOrEqual(3)
      expect(getThemeTokens(normalized)).toBe(getThemeTokens(normalized))
      const rootCss = buildRootThemeCss(normalized)
      expect(rootCss).toContain(`color-scheme: ${normalized.mode};`)
      expect(rootCss).toContain(`--reference-accent: ${tokens.accent};`)
    }
  })

  it('编辑内置预设保存时生成自定义副本，原内置预设保持不变；自定义预设原地更新并可删除', () => {
    const initial = defaultColorThemeSettings()
    const draft = cloneColorThemeDraft(initial)
    expect(isColorThemePresetDirty(initial, draft, DEFAULT_COLOR_THEME_PRESET.id)).toBe(false)

    draft.presets[0] = {
      ...draft.presets[0],
      baseColors: { ...draft.presets[0].baseColors, primary: '#0ea5e9' },
    }
    expect(isColorThemePresetDirty(initial, draft, DEFAULT_COLOR_THEME_PRESET.id)).toBe(true)

    const saved = materializeColorThemePreset(initial, draft, DEFAULT_COLOR_THEME_PRESET.id, () => 'custom-1')
    expect(saved).not.toBeNull()
    expect(saved!.savedPreset.id).toBe('custom-1')
    expect(saved!.savedPreset.name).toContain('副本')
    expect(saved!.settings.activePresetId).toBe('custom-1')
    expect(saved!.settings.customPresets).toHaveLength(1)
    expect(resolveColorThemePreset(initial).baseColors.primary).toBe(DEFAULT_COLOR_THEME_PRESET.baseColors.primary)

    const updatedDraft = cloneColorThemeDraft(saved!.settings)
    const customIdx = updatedDraft.presets.findIndex(item => item.id === 'custom-1')
    updatedDraft.presets[customIdx] = {
      ...updatedDraft.presets[customIdx],
      name: '海盐蓝',
    }
    const updated = materializeColorThemePreset(saved!.settings, updatedDraft, 'custom-1', () => 'unused')
    expect(updated?.savedPreset.id).toBe('custom-1')
    expect(updated?.savedPreset.name).toBe('海盐蓝')

    const afterDelete = removeCustomColorThemePreset(updated!.settings, 'custom-1')
    expect(afterDelete.customPresets).toEqual([])
    expect(afterDelete.activePresetId).toBe(DEFAULT_COLOR_THEME_PRESET.id)
  })

  it('JSON 导出与导入无损往返，且拒绝渐变或脚本等非法 CSS 值', () => {
    const json = serializeColorThemePreset(COLOR_THEME_BUILTIN_PRESETS[1])
    const imported = parseColorThemePresetImport(json, () => 'imp')
    expect(imported).toHaveLength(1)
    expect(imported[0].name).toBe(COLOR_THEME_BUILTIN_PRESETS[1].name)

    expect(() => assertSafeColorValue('linear-gradient(#000, #fff)', 'primary')).toThrow()
    expect(() => assertSafeColorValue('url(javascript:alert(1))', 'primary')).toThrow()
    expect(() => parseColorThemePresetImport('{not-json')).toThrow()

    const fallback = normalizeColorThemeSettings({
      activePresetId: 'non-existent',
      customPresets: [{ broken: true }],
    })
    expect(fallback.activePresetId).toBe(DEFAULT_COLOR_THEME_PRESET.id)
    expect(fallback.customPresets).toEqual([])

    const rgba = parseCssColor('rgba(25, 118, 210, 0.5)')
    expect(rgba).toEqual({ r: 25, g: 118, b: 210, a: 0.5 })
    expect(formatCssColor(rgba!)).toBe('rgba(25, 118, 210, 0.5)')
  })
})
