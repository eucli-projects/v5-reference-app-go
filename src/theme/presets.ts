// 颜色主题预设唯一事实源：修改主题配色或新增预设只需编辑本文件。
// 全应用所有视觉层级（背景、表面、控件、边框、滚动条、Toast、壁纸白纱）均由这 10 个基础色自动派生。

export type ColorThemeMode = 'light' | 'dark'

export type BaseColors = {
  background: string
  surface: string
  surfaceCode: string
  primary: string
  secondary: string
  text: string
  border: string
  success: string
  warning: string
  danger: string
}

export type ColorThemePreset = {
  id: string
  name: string
  description: string
  mode: ColorThemeMode
  baseColors: BaseColors
}

export const BASE_COLOR_KEYS: ReadonlyArray<keyof BaseColors> = [
  'background',
  'surface',
  'surfaceCode',
  'primary',
  'secondary',
  'text',
  'border',
  'success',
  'warning',
  'danger',
]

export const BASE_COLOR_LABELS: Record<keyof BaseColors, string> = {
  background: '应用底色',
  surface: '卡片表面',
  surfaceCode: '代码表面',
  primary: '主强调色',
  secondary: '次强调色',
  text: '主文字色',
  border: '边框色',
  success: '成功状态',
  warning: '警告状态',
  danger: '危险状态',
}

export const COLOR_THEME_BUILTIN_PRESETS: ReadonlyArray<ColorThemePreset> = [
  {
    id: 'misty-blue',
    name: '晨雾蓝',
    description: '默认浅色工作台，清透克制，适合长时间阅读与日常操作。',
    mode: 'light',
    baseColors: {
      background: '#f6f8fb',
      surface: '#ffffff',
      surfaceCode: '#eef3f8',
      primary: '#1976d2',
      secondary: '#4f46e5',
      text: '#111827',
      border: 'rgba(15, 23, 42, 0.12)',
      success: '#2e7d32',
      warning: '#ed6c02',
      danger: '#d32f2f',
    },
  },
  {
    id: 'moss-green',
    name: '苔林绿',
    description: '自然低饱和绿色工作台，强调安静、护眼与稳定阅读体验。',
    mode: 'light',
    baseColors: {
      background: '#edf7ef',
      surface: '#fbfff7',
      surfaceCode: '#e5f2e9',
      primary: '#3f7a53',
      secondary: '#0f766e',
      text: '#17351f',
      border: 'rgba(23, 53, 31, 0.14)',
      success: '#16a34a',
      warning: '#ca8a04',
      danger: '#dc2626',
    },
  },
  {
    id: 'parchment-scroll',
    name: '羊皮纸',
    description: '温暖柔和的纸张色调，降低冷白刺眼感，适合写作与笔记。',
    mode: 'light',
    baseColors: {
      background: '#f3ead7',
      surface: '#fff9ec',
      surfaceCode: '#eee2c7',
      primary: '#9a6b3d',
      secondary: '#a16207',
      text: '#3f2f1c',
      border: 'rgba(63, 47, 28, 0.16)',
      success: '#15803d',
      warning: '#b45309',
      danger: '#b91c1c',
    },
  },
  {
    id: 'wisteria-purple',
    name: '紫藤雾',
    description: '轻盈清透的淡紫层级，兼顾辨识度与柔和视觉层次。',
    mode: 'light',
    baseColors: {
      background: '#f3efff',
      surface: '#fcfaff',
      surfaceCode: '#eae2fa',
      primary: '#7c5cbf',
      secondary: '#9333ea',
      text: '#2e214f',
      border: 'rgba(46, 33, 79, 0.14)',
      success: '#16a34a',
      warning: '#d97706',
      danger: '#dc2626',
    },
  },
  {
    id: 'peach-pink',
    name: '蜜桃粉',
    description: '明快柔和的暖粉工作台，轻松亲和且层次分明。',
    mode: 'light',
    baseColors: {
      background: '#fff1f2',
      surface: '#fffaf7',
      surfaceCode: '#fbe6e9',
      primary: '#c25d72',
      secondary: '#ea580c',
      text: '#4a1d2a',
      border: 'rgba(74, 29, 42, 0.14)',
      success: '#16a34a',
      warning: '#ea580c',
      danger: '#dc2626',
    },
  },
  {
    id: 'sakura-night',
    name: '暮樱墨',
    description: '偏暗的紫樱深色工作台，低眩光、适合夜间与沉浸式工作。',
    mode: 'dark',
    baseColors: {
      background: '#11101b',
      surface: '#1c1828',
      surfaceCode: '#262036',
      primary: '#d48ab0',
      secondary: '#a78bfa',
      text: '#f5f3f7',
      border: 'rgba(245, 243, 247, 0.14)',
      success: '#34d399',
      warning: '#fbbf24',
      danger: '#fb7185',
    },
  },
  {
    id: 'midnight-slate',
    name: '深夜蓝墨',
    description: '沉稳冷峻的蓝灰深色主题，高对比度且信息层级清晰。',
    mode: 'dark',
    baseColors: {
      background: '#0f172a',
      surface: '#162033',
      surfaceCode: '#1e293b',
      primary: '#60a5fa',
      secondary: '#38bdf8',
      text: '#f1f5f9',
      border: 'rgba(241, 245, 249, 0.14)',
      success: '#34d399',
      warning: '#f59e0b',
      danger: '#f87171',
    },
  },
]

export const DEFAULT_COLOR_THEME_PRESET = COLOR_THEME_BUILTIN_PRESETS[0]
export const BUILTIN_COLOR_THEME_IDS = new Set(COLOR_THEME_BUILTIN_PRESETS.map(preset => preset.id))
