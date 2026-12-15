import { buildRootThemeCss } from './derive'
import type { ColorThemePreset } from './presets'

// 通过受控 <style> 同步将激活预设写入 :root，零 useEffect、零闪烁，
// 并自动覆盖主窗口、Portal 悬浮 Toast、全局无轨滚动条与弹窗。
export function ThemeStyle({ preset }: { preset: Pick<ColorThemePreset, 'id' | 'mode' | 'baseColors'> }) {
  return (
    <style data-theme-style={preset.id} data-theme-mode={preset.mode}>
      {buildRootThemeCss(preset)}
    </style>
  )
}
