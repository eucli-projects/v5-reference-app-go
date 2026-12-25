import * as React from 'react'
import { createPortal } from 'react-dom'
import { IconClose } from '../components/Icons'
import { RangeSlider } from '../components/RangeSlider'
import { useToast } from '../feedback'
import { formatCssColor, formatHexColor, parseCssColor } from './colorMath'
import {
  cloneColorThemeDraft,
  clonePreset,
  createThemePresetId,
  isColorThemePresetDirty,
  materializeColorThemePreset,
  parseColorThemePresetImport,
  removeCustomColorThemePreset,
  serializeColorThemePreset,
  uniqueColorThemePresetName,
  type ColorThemeDraft,
  type ColorThemeSettings,
} from './model'
import {
  BASE_COLOR_KEYS,
  BASE_COLOR_LABELS,
  BUILTIN_COLOR_THEME_IDS,
  type ColorThemeMode,
  type ColorThemePreset,
} from './presets'

type ColorThemeSettingsProps = {
  settings: ColorThemeSettings
  draft: ColorThemeDraft | null
  busy: boolean
  onDraftChange: (draft: ColorThemeDraft | null) => void
  onCommitSettings: (next: ColorThemeSettings, toastMessage: string) => Promise<void> | void
}

function ThemePresetBadge({ presetId, dirty }: { presetId: string; dirty: boolean }) {
  if (dirty) return <span className="reference-pill reference-pill-accent">未保存</span>
  if (BUILTIN_COLOR_THEME_IDS.has(presetId)) return <span className="reference-pill">内置</span>
  return <span className="reference-pill">自定义</span>
}

function ThemePresetList(props: {
  presets: ColorThemePreset[]
  selectedId: string
  settings: ColorThemeSettings
  draft: ColorThemeDraft | null
  busy: boolean
  onSelect: (presetId: string) => void
}) {
  const { presets, selectedId, settings, draft, busy, onSelect } = props
  return (
    <div className="reference-theme-list" role="listbox" aria-label="配色预设列表">
      {presets.map(preset => {
        const active = preset.id === selectedId
        const presetDirty = isColorThemePresetDirty(settings, draft, preset.id)
        return (
          <button
            key={preset.id}
            type="button"
            role="option"
            aria-selected={active}
            data-theme-preset={preset.id}
            className={`reference-theme-item${active ? ' is-active' : ''}`}
            disabled={busy}
            onClick={() => onSelect(preset.id)}
          >
            <span className="reference-theme-dots" aria-hidden="true">
              <span style={{ background: preset.baseColors.background }} />
              <span style={{ background: preset.baseColors.primary }} />
              <span style={{ background: preset.baseColors.secondary }} />
            </span>
            <span className="reference-theme-item-name">{preset.name}</span>
            <ThemePresetBadge presetId={preset.id} dirty={presetDirty} />
          </button>
        )
      })}
    </div>
  )
}

function ThemePresetEditor(props: {
  selected: ColorThemePreset
  dirty: boolean
  isBuiltin: boolean
  busy: boolean
  onUpdate: (updater: (preset: ColorThemePreset) => ColorThemePreset) => void
  onSave: () => void
  onDiscard: () => void
  onDelete: () => void
}) {
  const { selected, dirty, isBuiltin, busy, onUpdate, onSave, onDiscard, onDelete } = props
  const parsedBorder = parseCssColor(selected.baseColors.border)
  const borderAlphaPercent = parsedBorder ? Math.round(parsedBorder.a * 100) : 100

  return (
    <div className="reference-theme-editor">
      <div className="reference-theme-editor-head">
        <label className="reference-field reference-theme-name-field">
          <span>预设名称</span>
          <input
            value={selected.name}
            disabled={busy}
            onChange={event => onUpdate(item => ({ ...item, name: event.target.value }))}
          />
        </label>

        <div className="reference-field">
          <span>明暗模式</span>
          <div className="reference-segmented" role="group" aria-label="明暗模式">
            {(['light', 'dark'] as ColorThemeMode[]).map(mode => (
              <button
                key={mode}
                type="button"
                className={`reference-segmented-btn${selected.mode === mode ? ' is-active' : ''}`}
                disabled={busy}
                onClick={() => onUpdate(item => ({ ...item, mode }))}
              >
                {mode === 'light' ? '浅色' : '深色'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {selected.description ? <p className="reference-muted">{selected.description}</p> : null}

      <div className="reference-swatch-grid">
        {BASE_COLOR_KEYS.map(key => (
          <ThemeColorSwatch
            key={`${selected.id}:${key}`}
            label={BASE_COLOR_LABELS[key]}
            value={selected.baseColors[key]}
            disabled={busy}
            onChange={nextValue =>
              onUpdate(item => ({
                ...item,
                baseColors: { ...item.baseColors, [key]: nextValue },
              }))
            }
          />
        ))}
      </div>

      {parsedBorder ? (
        <div className="reference-theme-border-alpha">
          <RangeSlider
            label="边框透明度"
            min={0}
            max={100}
            step={2}
            value={borderAlphaPercent}
            disabled={busy}
            compact
            formatValue={v => `${v}%`}
            onChange={nextAlpha =>
              onUpdate(item => ({
                ...item,
                baseColors: {
                  ...item.baseColors,
                  border: formatCssColor({ ...parsedBorder, a: nextAlpha / 100 }),
                },
              }))
            }
          />
        </div>
      ) : null}

      <div className="reference-actions">
        <button
          type="button"
          className="reference-btn is-primary"
          disabled={busy || !dirty}
          onClick={onSave}
        >
          {dirty ? '保存预设' : '已保存'}
        </button>
        {dirty ? (
          <button type="button" className="reference-btn" disabled={busy} onClick={onDiscard}>
            还原修改
          </button>
        ) : null}
        {!isBuiltin ? (
          <button
            type="button"
            className="reference-btn is-danger"
            disabled={busy}
            onClick={onDelete}
          >
            删除预设
          </button>
        ) : null}
      </div>
    </div>
  )
}

export function ColorThemeSettings(props: ColorThemeSettingsProps) {
  const { settings, draft, busy, onDraftChange, onCommitSettings } = props
  const toast = useToast()
  const activeDraft = draft ?? cloneColorThemeDraft(settings)
  const selected =
    activeDraft.presets.find(item => item.id === activeDraft.activePresetId) ?? activeDraft.presets[0]
  const dirty = selected ? isColorThemePresetDirty(settings, draft, selected.id) : false
  const isBuiltin = selected ? BUILTIN_COLOR_THEME_IDS.has(selected.id) : true
  const isSavedCustom = Boolean(
    selected && settings.customPresets.some(item => item.id === selected.id),
  )

  const [importOpen, setImportOpen] = React.useState(false)
  const [importText, setImportText] = React.useState('')

  const updateSelected = (updater: (preset: ColorThemePreset) => ColorThemePreset) => {
    if (!selected) return
    const nextPresets = activeDraft.presets.map(item =>
      item.id === selected.id ? updater(clonePreset(item)) : item,
    )
    onDraftChange({ activePresetId: activeDraft.activePresetId, presets: nextPresets })
  }

  const handleSelectPreset = (presetId: string) => {
    const nextDraft: ColorThemeDraft = {
      activePresetId: presetId,
      presets: activeDraft.presets,
    }
    const isPersisted =
      BUILTIN_COLOR_THEME_IDS.has(presetId) ||
      settings.customPresets.some(item => item.id === presetId)
    onDraftChange(nextDraft)
    if (isPersisted && settings.activePresetId !== presetId) {
      const target = nextDraft.presets.find(item => item.id === presetId)
      void onCommitSettings(
        { ...settings, activePresetId: presetId },
        `已切换主题：${target?.name ?? presetId}`,
      )
    }
  }

  const handleAddPreset = () => {
    if (!selected) return
    const used = new Set(activeDraft.presets.map(item => item.name))
    const newId = createThemePresetId()
    const created: ColorThemePreset = {
      ...clonePreset(selected),
      id: newId,
      name: uniqueColorThemePresetName(`${selected.name} 自定义`, used),
      description: '基于当前配色新建的自定义预设。',
    }
    onDraftChange({
      activePresetId: newId,
      presets: [...activeDraft.presets, created],
    })
  }

  const handleSavePreset = () => {
    if (!selected) return
    try {
      const materialized = materializeColorThemePreset(settings, activeDraft, selected.id)
      if (!materialized) return
      onDraftChange(materialized.draft)
      void onCommitSettings(
        materialized.settings,
        `配色预设「${materialized.savedPreset.name}」已保存`,
      )
    } catch (error) {
      toast.show(String((error as { message?: string })?.message || error || '保存配色失败'), 'error')
    }
  }

  const handleDiscardChanges = () => {
    if (!selected) return
    const original = cloneColorThemeDraft(settings).presets.find(item => item.id === selected.id)
    if (!original) {
      const remaining = activeDraft.presets.filter(item => item.id !== selected.id)
      const fallbackId = remaining[0]?.id ?? settings.activePresetId
      onDraftChange({ activePresetId: fallbackId, presets: remaining })
      return
    }
    updateSelected(() => original)
  }

  const handleDeleteCustom = () => {
    if (!selected || isBuiltin) return
    if (!isSavedCustom) {
      handleDiscardChanges()
      return
    }
    const nextSettings = removeCustomColorThemePreset(settings, selected.id)
    onDraftChange(cloneColorThemeDraft(nextSettings))
    void onCommitSettings(nextSettings, `已删除自定义配色「${selected.name}」`)
  }

  const handleImportSubmit = () => {
    const raw = importText.trim()
    if (!raw) {
      toast.show('请先粘贴配色 JSON', 'error')
      return
    }
    try {
      const imported = parseColorThemePresetImport(raw)
      const used = new Set(activeDraft.presets.map(item => item.name))
      const renamed = imported.map(item => {
        const name = uniqueColorThemePresetName(item.name, used)
        used.add(name)
        return { ...item, name }
      })
      const first = renamed[0]
      onDraftChange({
        activePresetId: first.id,
        presets: [...activeDraft.presets, ...renamed],
      })
      setImportOpen(false)
      setImportText('')
      toast.show(`已导入 ${renamed.length} 套配色到草稿，点击保存生效`, 'success')
    } catch (error) {
      toast.show(String((error as { message?: string })?.message || error || '导入失败'), 'error')
    }
  }

  if (!selected) return null

  return (
    <div className="reference-settings-stack">
      <article className="reference-panel">
        <div className="reference-panel-head">
          <div>
            <h2>颜色主题系统</h2>
            <p className="reference-muted">
              全部配色集中在单一预设源，切换即实时生效；编辑内置预设并保存时自动生成自定义副本，原版保持不变。
            </p>
          </div>
          <span className="reference-pill" data-theme-active-mode={selected.mode}>
            {selected.mode === 'dark' ? '深色主题' : '浅色主题'}
          </span>
        </div>

        <div className="reference-theme-layout">
          <div className="reference-theme-sidebar">
            <ThemePresetList
              presets={activeDraft.presets}
              selectedId={selected.id}
              settings={settings}
              draft={draft}
              busy={busy}
              onSelect={handleSelectPreset}
            />

            <div className="reference-theme-sidebar-actions">
              <button type="button" className="reference-btn" onClick={handleAddPreset} disabled={busy}>
                + 新增预设
              </button>
              <button
                type="button"
                className="reference-btn"
                onClick={() => {
                  setImportText('')
                  setImportOpen(true)
                }}
                disabled={busy}
              >
                导入 / 导出 JSON
              </button>
            </div>
          </div>

          <ThemePresetEditor
            selected={selected}
            dirty={dirty}
            isBuiltin={isBuiltin}
            busy={busy}
            onUpdate={updateSelected}
            onSave={handleSavePreset}
            onDiscard={handleDiscardChanges}
            onDelete={handleDeleteCustom}
          />
        </div>
      </article>

      {importOpen ? (
        <ThemeJsonDialog
          value={importText}
          onChange={setImportText}
          onFillCurrent={() => setImportText(serializeColorThemePreset(selected))}
          onSubmit={handleImportSubmit}
          onClose={() => setImportOpen(false)}
        />
      ) : null}
    </div>
  )
}

function ThemeJsonDialog(props: {
  value: string
  onChange: (next: string) => void
  onFillCurrent: () => void
  onSubmit: () => void
  onClose: () => void
}) {
  const { value, onChange, onFillCurrent, onSubmit, onClose } = props
  const focusedRef = React.useRef(false)
  const attachDialog = React.useCallback((node: HTMLDivElement | null) => {
    if (node && !focusedRef.current) {
      focusedRef.current = true
      node.focus({ preventScroll: true })
    }
  }, [])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="reference-modal-backdrop"
      role="presentation"
      onClick={onClose}
      onKeyDown={event => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div
        ref={attachDialog}
        tabIndex={-1}
        className="reference-modal"
        role="dialog"
        aria-modal="true"
        aria-label="导入或导出配色 JSON"
        onClick={event => event.stopPropagation()}
      >
        <div className="reference-modal-head">
          <h3>导入 / 导出配色 JSON</h3>
          <button
            type="button"
            className="reference-icon-button"
            aria-label="关闭对话框"
            onClick={onClose}
          >
            <IconClose />
          </button>
        </div>
        <div className="reference-modal-body">
          <p className="reference-muted">
            粘贴单个配色对象或包含 presets 数组的 JSON；也可先填入当前预设结构直接复制。
          </p>
          <textarea
            className="reference-json-textarea"
            rows={10}
            value={value}
            placeholder='{ "name": "我的主题", "mode": "light", "baseColors": { ... } }'
            onChange={event => onChange(event.target.value)}
          />
        </div>
        <div className="reference-modal-actions">
          <button type="button" className="reference-btn" onClick={onFillCurrent}>
            填入当前预设 JSON
          </button>
          <div className="reference-topbar-spacer" />
          <button type="button" className="reference-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="reference-btn is-primary" onClick={onSubmit}>
            导入到草稿
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function ThemeColorSwatch(props: {
  label: string
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const { label, value, disabled, onChange } = props
  const parsed = parseCssColor(value)
  const hexValue = parsed ? formatHexColor(parsed) : '#000000'

  return (
    <div className="reference-swatch-card">
      <label className="reference-swatch-preview">
        <span className="reference-swatch-fill" style={{ background: value }} aria-hidden="true" />
        <input
          type="color"
          aria-label={`选择${label}`}
          value={hexValue}
          disabled={disabled}
          onChange={event => {
            const picked = parseCssColor(event.target.value)
            if (!picked) return
            onChange(formatCssColor({ ...picked, a: parsed?.a ?? 1 }))
          }}
        />
      </label>
      <div className="reference-swatch-meta">
        <span className="reference-swatch-label">{label}</span>
        <span className="reference-swatch-code" title={value}>
          {value}
        </span>
      </div>
    </div>
  )
}
