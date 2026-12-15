import {
  adjustLightness,
  ensureContrast,
  formatShadow,
  mixColors,
  parseCssColor,
  pickReadableOn,
  withAlpha,
} from './colorMath'
import { BASE_COLOR_KEYS, type BaseColors, type ColorThemeMode, type ColorThemePreset } from './presets'

export type ThemeTokens = {
  canvas: string
  surface: string
  surfaceMuted: string
  surfaceStrong: string
  topbar: string
  toolbar: string
  codeBg: string
  codeText: string
  text: string
  textMuted: string
  textOnAccent: string
  border: string
  borderStrong: string
  accent: string
  accentHover: string
  accentSoft: string
  accentRing: string
  secondary: string
  secondarySoft: string
  hoverBg: string
  tabHoverBg: string
  inputBg: string
  inputFocusBg: string
  inputFocusBorder: string
  controlText: string
  disabledText: string
  closeHoverBg: string
  closeHoverText: string
  success: string
  successSoft: string
  warning: string
  warningSoft: string
  danger: string
  dangerSoft: string
  scrollbarThumb: string
  sliderTrack: string
  sliderThumbBorder: string
  sliderThumbInner: string
  cardShadow: string
  shadowSoft: string
  shadowStrong: string
  overlayBackdrop: string
  toastBg: string
  toastText: string
  toastBorder: string
  toastShadow: string
  toastWarningBorder: string
  toastErrorBg: string
  toastErrorText: string
  toastErrorBorder: string
  toastInfoIcon: string
  toastSuccessIcon: string
  toastWarningIcon: string
  toastErrorIcon: string
  toastActionBg: string
  toastActionHoverBg: string
  toastActionText: string
  toastCloseBg: string
  toastCloseHoverBg: string
  toastCloseText: string
  toastRingTrack: string
  toastFocusRing: string
}

const CACHE_LIMIT = 32
const derivedCache = new Map<string, ThemeTokens>()

export function colorThemeSignature(preset: Pick<ColorThemePreset, 'mode' | 'baseColors'>): string {
  const parts: string[] = [preset.mode]
  for (const key of BASE_COLOR_KEYS) {
    parts.push(preset.baseColors[key])
  }
  return parts.join('\u0000')
}

export function deriveThemeTokens(base: BaseColors, mode: ColorThemeMode): ThemeTokens {
  const isDark = mode === 'dark'
  const text = ensureContrast(base.text, base.background, mode, 4.5)
  const textOnAccent = pickReadableOn(base.primary)
  const surfaceMuted = isDark
    ? mixColors(base.surface, base.text, 0.08)
    : mixColors(base.surface, base.text, 0.045)
  const surfaceStrong = isDark
    ? mixColors(base.surface, base.text, 0.14)
    : mixColors(base.surface, base.text, 0.08)
  const toastBg = isDark
    ? withAlpha(mixColors(base.surface, base.text, 0.16), 0.96)
    : withAlpha(mixColors(base.text, '#000000', 0.15), 0.94)
  const toastText = pickReadableOn(toastBg)
  const toastErrorBg = withAlpha(isDark ? adjustLightness(base.danger, -0.22) : adjustLightness(base.danger, -0.14), 0.96)
  const toastErrorText = pickReadableOn(toastErrorBg)
  const toastSuccessIcon = ensureContrast(isDark ? base.success : adjustLightness(base.success, 0.24), toastBg, 'dark', 3)
  const toastInfoIcon = ensureContrast(isDark ? base.primary : adjustLightness(base.primary, 0.28), toastBg, 'dark', 3)
  const toastWarningIcon = ensureContrast(isDark ? base.warning : adjustLightness(base.warning, 0.22), toastBg, 'dark', 3)
  const toastErrorIcon = ensureContrast(adjustLightness(base.danger, 0.34), toastErrorBg, 'dark', 3)

  const parsedBorder = parseCssColor(base.border)
  const borderAlpha = parsedBorder?.a ?? 0
  const borderStrong = withAlpha(
    parsedBorder ? base.border : base.text,
    borderAlpha <= 0.001 ? 0 : Math.min(1, borderAlpha * 1.45),
  )

  return {
    canvas: base.background,
    surface: base.surface,
    surfaceMuted,
    surfaceStrong,
    topbar: base.surface,
    toolbar: withAlpha(base.text, isDark ? 0.09 : 0.05),
    codeBg: base.surfaceCode,
    codeText: pickReadableOn(base.surfaceCode),
    text,
    textMuted: withAlpha(text, isDark ? 0.68 : 0.62),
    textOnAccent,
    border: base.border,
    borderStrong,
    accent: base.primary,
    accentHover: mixColors(base.primary, isDark ? '#ffffff' : '#000000', 0.16),
    accentSoft: withAlpha(base.primary, isDark ? 0.22 : 0.13),
    accentRing: withAlpha(base.primary, isDark ? 0.42 : 0.32),
    secondary: base.secondary,
    secondarySoft: withAlpha(base.secondary, isDark ? 0.2 : 0.12),
    hoverBg: withAlpha(base.text, isDark ? 0.08 : 0.05),
    tabHoverBg: withAlpha(base.text, isDark ? 0.1 : 0.065),
    inputBg: surfaceMuted,
    inputFocusBg: base.surface,
    inputFocusBorder: withAlpha(base.primary, 0.45),
    controlText: withAlpha(text, 0.78),
    disabledText: withAlpha(text, 0.4),
    closeHoverBg: base.danger,
    closeHoverText: pickReadableOn(base.danger),
    success: ensureContrast(base.success, base.surface, mode, 3),
    successSoft: withAlpha(base.success, isDark ? 0.2 : 0.13),
    warning: ensureContrast(base.warning, base.surface, mode, 3),
    warningSoft: withAlpha(base.warning, isDark ? 0.2 : 0.14),
    danger: ensureContrast(base.danger, base.surface, mode, 3),
    dangerSoft: withAlpha(base.danger, isDark ? 0.2 : 0.12),
    scrollbarThumb: base.primary,
    sliderTrack: withAlpha(base.text, isDark ? 0.22 : 0.14),
    sliderThumbBorder: base.surface,
    sliderThumbInner: withAlpha(textOnAccent, 0.88),
    cardShadow: formatShadow(base.text, isDark ? 0.24 : 0.055, 16, 0, 0, 4),
    shadowSoft: formatShadow(base.text, isDark ? 0.32 : 0.1, 20, 0, 0, 8),
    shadowStrong: formatShadow(base.text, isDark ? 0.48 : 0.2, 34, 0, 0, 14),
    overlayBackdrop: withAlpha(isDark ? '#000000' : base.text, isDark ? 0.64 : 0.42),
    toastBg,
    toastText,
    toastBorder: withAlpha(toastText, 0.16),
    toastShadow: formatShadow(base.text, isDark ? 0.46 : 0.24, 28, 0, 0, 10),
    toastWarningBorder: withAlpha(base.warning, 0.42),
    toastErrorBg,
    toastErrorText,
    toastErrorBorder: withAlpha(toastErrorText, 0.28),
    toastInfoIcon,
    toastSuccessIcon,
    toastWarningIcon,
    toastErrorIcon,
    toastActionBg: withAlpha(toastText, 0.14),
    toastActionHoverBg: withAlpha(toastText, 0.24),
    toastActionText: toastSuccessIcon,
    toastCloseBg: withAlpha(toastText, 0.12),
    toastCloseHoverBg: withAlpha(toastText, 0.24),
    toastCloseText: withAlpha(toastText, 0.86),
    toastRingTrack: withAlpha(toastText, 0.24),
    toastFocusRing: withAlpha(toastText, 0.55),
  }
}

export function getThemeTokens(preset: Pick<ColorThemePreset, 'mode' | 'baseColors'>): ThemeTokens {
  const sig = colorThemeSignature(preset)
  const cached = derivedCache.get(sig)
  if (cached) return cached
  const next = deriveThemeTokens(preset.baseColors, preset.mode)
  if (derivedCache.size >= CACHE_LIMIT) {
    const oldest = derivedCache.keys().next().value
    if (typeof oldest === 'string') derivedCache.delete(oldest)
  }
  derivedCache.set(sig, next)
  return next
}

export function themeCssVariables(tokens: ThemeTokens): Record<string, string> {
  return {
    '--reference-canvas': tokens.canvas,
    '--reference-surface': tokens.surface,
    '--reference-surface-muted': tokens.surfaceMuted,
    '--reference-surface-strong': tokens.surfaceStrong,
    '--reference-topbar-bg': tokens.topbar,
    '--reference-toolbar-bg': tokens.toolbar,
    '--reference-code-bg': tokens.codeBg,
    '--reference-code-text': tokens.codeText,
    '--reference-text': tokens.text,
    '--reference-text-muted': tokens.textMuted,
    '--reference-text-on-accent': tokens.textOnAccent,
    '--reference-border': tokens.border,
    '--reference-border-strong': tokens.borderStrong,
    '--reference-accent': tokens.accent,
    '--reference-accent-hover': tokens.accentHover,
    '--reference-accent-soft': tokens.accentSoft,
    '--reference-accent-ring': tokens.accentRing,
    '--reference-secondary': tokens.secondary,
    '--reference-secondary-soft': tokens.secondarySoft,
    '--reference-hover-bg': tokens.hoverBg,
    '--reference-tab-hover-bg': tokens.tabHoverBg,
    '--reference-input-bg': tokens.inputBg,
    '--reference-input-focus-bg': tokens.inputFocusBg,
    '--reference-input-focus-border': tokens.inputFocusBorder,
    '--reference-control-text': tokens.controlText,
    '--reference-disabled-text': tokens.disabledText,
    '--reference-close-hover-bg': tokens.closeHoverBg,
    '--reference-close-hover-text': tokens.closeHoverText,
    '--reference-success': tokens.success,
    '--reference-success-soft': tokens.successSoft,
    '--reference-warning': tokens.warning,
    '--reference-warning-soft': tokens.warningSoft,
    '--reference-danger': tokens.danger,
    '--reference-danger-soft': tokens.dangerSoft,
    '--reference-scrollbar-thumb': tokens.scrollbarThumb,
    '--reference-slider-track': tokens.sliderTrack,
    '--reference-slider-thumb-border': tokens.sliderThumbBorder,
    '--reference-slider-thumb-inner': tokens.sliderThumbInner,
    '--reference-card-shadow': tokens.cardShadow,
    '--reference-shadow-soft': tokens.shadowSoft,
    '--reference-shadow-strong': tokens.shadowStrong,
    '--reference-overlay-backdrop': tokens.overlayBackdrop,
    '--reference-toast-bg': tokens.toastBg,
    '--reference-toast-text': tokens.toastText,
    '--reference-toast-border': tokens.toastBorder,
    '--reference-toast-shadow': tokens.toastShadow,
    '--reference-toast-warning-border': tokens.toastWarningBorder,
    '--reference-toast-error-bg': tokens.toastErrorBg,
    '--reference-toast-error-text': tokens.toastErrorText,
    '--reference-toast-error-border': tokens.toastErrorBorder,
    '--reference-toast-info-icon': tokens.toastInfoIcon,
    '--reference-toast-success-icon': tokens.toastSuccessIcon,
    '--reference-toast-warning-icon': tokens.toastWarningIcon,
    '--reference-toast-error-icon': tokens.toastErrorIcon,
    '--reference-toast-action-bg': tokens.toastActionBg,
    '--reference-toast-action-hover-bg': tokens.toastActionHoverBg,
    '--reference-toast-action-text': tokens.toastActionText,
    '--reference-toast-close-bg': tokens.toastCloseBg,
    '--reference-toast-close-hover-bg': tokens.toastCloseHoverBg,
    '--reference-toast-close-text': tokens.toastCloseText,
    '--reference-toast-ring-track': tokens.toastRingTrack,
    '--reference-toast-focus-ring': tokens.toastFocusRing,
  }
}

export function buildRootThemeCss(preset: Pick<ColorThemePreset, 'mode' | 'baseColors'>): string {
  const vars = themeCssVariables(getThemeTokens(preset))
  const lines = Object.entries(vars).map(([key, value]) => `  ${key}: ${value};`)
  return `:root {\n  color-scheme: ${preset.mode};\n${lines.join('\n')}\n}`
}
