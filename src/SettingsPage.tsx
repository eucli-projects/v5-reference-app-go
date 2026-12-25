import * as React from 'react'
import { SettingsTabs, type SettingsTabItem } from './components/SettingsTabs'
import { RangeSlider } from './components/RangeSlider'
import { useToast } from './feedback'
import { dataDirLockMessage, formatOverrideSource } from './launchOverrides'
import { ScrollArea } from './scrollbar'
import {
  ColorThemeSettings,
  type ColorThemeDraft,
  type ColorThemeSettingsModel,
} from './theme'
import type {
  BackendPhase,
  DataDirStatus,
  DirectClient,
  DisplayOverrideEntry,
  FwLaunchInfo,
  ReferenceSettings,
} from './types'
import { WallpaperSettings, type WallpaperSettingsModel } from './wallpaper'

export type SettingsTab = 'overview' | 'theme' | 'wallpaper' | 'data' | 'backend' | 'example' | 'components'

const SETTINGS_TABS: Array<SettingsTabItem<SettingsTab>> = [
  { id: 'overview', label: '概览' },
  { id: 'theme', label: '主题配色' },
  { id: 'wallpaper', label: '壁纸' },
  { id: 'data', label: '数据' },
  { id: 'backend', label: '后台' },
  { id: 'example', label: '示例设置' },
  { id: 'components', label: '自绘组件' },
]

const DEMO_PROGRESS_TOTAL = 3
const DEMO_SCROLL_ITEMS = Array.from({ length: 14 }, (_, index) => ({
  id: index + 1,
  label: `示例滚动条目 ${String(index + 1).padStart(2, '0')} — 隐形轨道不占宽，纯色滑块默认跟随主题色`,
}))

type SettingsPageProps = {
  activeTab: SettingsTab
  onTabChange: (tab: SettingsTab) => void
  launchInfo: FwLaunchInfo
  activeOverrides: ReadonlyArray<DisplayOverrideEntry>
  initialCommand: string | null
  runtimeCommand: string | null
  status: DataDirStatus | null
  settings: ReferenceSettings | null
  message: string
  health: Record<string, unknown> | null
  client: DirectClient | null
  phase: BackendPhase
  busy: boolean
  themeSettings: ColorThemeSettingsModel
  themeDraft: ColorThemeDraft | null
  wallpaperSettings: WallpaperSettingsModel
  onThemeDraftChange: (draft: ColorThemeDraft | null) => void
  onCommitThemeSettings: (next: ColorThemeSettingsModel, toastMessage: string) => Promise<void> | void
  onPreviewWallpaperSettings: (next: WallpaperSettingsModel) => void
  onCommitWallpaperSettings: (next: WallpaperSettingsModel, toastMessage?: string) => Promise<void> | void
  onMessageChange: (message: string) => void
  onSaveSettings: () => Promise<void> | void
  onPickDataDir: () => Promise<void> | void
  onRestartBackend: () => Promise<void> | void
}

function FieldValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}

function ComponentsDemoPanel() {
  const toast = useToast()
  const [sliderDemoValue, setSliderDemoValue] = React.useState(64)
  const [progressDemoStep, setProgressDemoStep] = React.useState(0)

  const handleAdvanceProgressDemo = React.useCallback(() => {
    const nextStep = progressDemoStep + 1
    if (nextStep < DEMO_PROGRESS_TOTAL) {
      setProgressDemoStep(nextStep)
      toast.put('demo-progress', {
        kind: 'progress',
        message: '示例任务处理中',
        progress: { completed: nextStep, total: DEMO_PROGRESS_TOTAL },
        actions: [
          {
            label: '取消',
            run: () => {
              setProgressDemoStep(0)
              toast.clear('demo-progress')
            },
          },
        ],
      })
      return
    }
    setProgressDemoStep(0)
    toast.put('demo-progress', {
      kind: 'success',
      message: '示例任务已完成',
    })
  }, [progressDemoStep, toast])

  const progressButtonLabel =
    progressDemoStep === 0
      ? '开始进度（1/3）'
      : progressDemoStep < DEMO_PROGRESS_TOTAL - 1
        ? `推进进度（${progressDemoStep + 1}/${DEMO_PROGRESS_TOTAL}）`
        : '完成进度'

  return (
    <div className="reference-settings-stack">
      <article className="reference-panel">
        <h2>数值滑动条</h2>
        <p className="reference-muted">
          带凹槽底轨与主题色填充的零依赖自绘滑动条，支持指针拖拽与方向键 / PageUp / PageDown / Home / End 键盘微调（仅内容区滚动条采用隐形无轨设计）。
        </p>
        <div className="reference-demo-body">
          <RangeSlider
            label="示范强度"
            min={0}
            max={100}
            step={1}
            value={sliderDemoValue}
            onChange={setSliderDemoValue}
            formatValue={value => `${value}%`}
          />
        </div>
      </article>

      <article className="reference-panel">
        <h2>悬浮反馈（Toast）</h2>
        <p className="reference-muted">
          统一使用中下方悬浮 Toast 承接临时提示、操作错误与后台进度，不插入内联提示块、不引起页面布局跳变、不抢夺当前焦点。
        </p>
        <div className="reference-actions">
          <button
            type="button"
            onClick={() => toast.put('demo', { kind: 'success', message: '操作已完成，稍后自动消失' })}
          >
            成功提示
          </button>
          <button
            type="button"
            onClick={() => toast.put('demo', { kind: 'info', message: '悬浮提示不占布局且不抢焦点' })}
          >
            信息提示
          </button>
          <button
            type="button"
            onClick={() => toast.put('demo', { kind: 'warning', message: '检测到可恢复异常，悬停可暂停倒计时' })}
          >
            警告提示
          </button>
          <button
            type="button"
            onClick={() =>
              toast.put('demo', {
                kind: 'error',
                message: '示例请求失败，可悬停阅读、手动关闭或重试',
                actions: [
                  {
                    label: '重试',
                    run: () => toast.put('demo', { kind: 'success', message: '重试已成功' }),
                  },
                ],
              })
            }
          >
            错误提示
          </button>
          <button type="button" onClick={handleAdvanceProgressDemo}>
            {progressButtonLabel}
          </button>
        </div>
      </article>

      <article className="reference-panel">
        <h2>全局隐形轨道滚动条</h2>
        <p className="reference-muted">
          全站默认隐藏原生轨道并释放 0px 占位，任意普通 <code>overflow: auto</code> 容器均自动附着跟随主题色的纯色悬浮滑块（支持竖/横双轴与直接拖拽）；需要常驻指示时也可按需使用 <code>ScrollArea</code>。
        </p>
        <div className="reference-scroll-demo-grid">
          <div className="reference-scroll-demo-column">
            <div className="reference-scroll-demo-caption">全局自动生效（普通 overflow: auto）</div>
            <div
              className="reference-scroll-demo-box"
              data-demo-scroll="auto"
              tabIndex={0}
              aria-label="全局自动滚动条演示区"
            >
              <div className="reference-scroll-demo-content">
                <div className="reference-scroll-demo-wide">
                  横向溢出示例：无需包裹任何组件，悬停或横向滚动时底部自动浮现主题色纯色滑块，不占容器高度。
                </div>
                {DEMO_SCROLL_ITEMS.map(item => (
                  <div key={item.id} className="reference-scroll-demo-row">
                    {item.label}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="reference-scroll-demo-column">
            <div className="reference-scroll-demo-caption">显式组件（ScrollArea · alwaysVisible）</div>
            <ScrollArea
              className="reference-scroll-demo-managed"
              viewportClassName="reference-scroll-demo-managed-viewport"
              ariaLabel="常驻滑块滚动区演示"
              alwaysVisible
              data-demo-scroll="managed"
            >
              <div className="reference-scroll-demo-content">
                {DEMO_SCROLL_ITEMS.map(item => (
                  <div key={item.id} className="reference-scroll-demo-row">
                    {item.label}
                  </div>
                ))}
              </div>
            </ScrollArea>
          </div>
        </div>
      </article>
    </div>
  )
}

function formatWritableStatus(status: DataDirStatus | null): string {
  if (status?.writable) return '可写'
  if (status?.error) return `不可写（${status.error}）`
  return '不可写或未知'
}

function formatBackendBadgeLabel(phase: BackendPhase): string {
  if (phase === 'ready') return 'Backend Ready'
  if (phase === 'failed') return 'Needs Attention'
  return 'Starting'
}

function ActiveOverridesPanel({ overrides }: { overrides: ReadonlyArray<DisplayOverrideEntry> }) {
  if (overrides.length === 0) return null
  return (
    <article className="reference-panel reference-override-panel" data-launch-overrides-panel="true">
      <div className="reference-panel-head">
        <div>
          <h2>当前生效的非默认覆写</h2>
          <p className="reference-muted">
            本次启动存在非默认配置覆写；以下各项均覆盖了默认运行行为。
          </p>
        </div>
        <span className="reference-pill reference-pill-warning">{overrides.length} 项覆写</span>
      </div>
      <dl className="reference-override-list">
        {overrides.map(item => (
          <React.Fragment key={item.key}>
            <dt>{item.label}</dt>
            <dd className="reference-override-item" data-override-key={item.key} data-override-source={item.source}>
              <code className="reference-override-value">{item.value}</code>
              <span className="reference-pill reference-pill-warning">{formatOverrideSource(item.source)}</span>
            </dd>
          </React.Fragment>
        ))}
      </dl>
    </article>
  )
}

function DataDirPanel(props: {
  status: DataDirStatus | null
  busy: boolean
  onPickDataDir: () => Promise<void> | void
}) {
  const { status, busy, onPickDataDir } = props
  const lockMessage = dataDirLockMessage(status)
  const isLocked = lockMessage !== null
  return (
    <div className="reference-settings-stack">
      <article className="reference-panel">
        <h2>数据目录</h2>
        <dl>
          <FieldValue label="当前目录" value={status?.dataDir || '读取中'} />
          <FieldValue label="默认目录" value={status?.defaultDataDir || '读取中'} />
          {status?.dataDirOverride ? (
            <FieldValue
              label="启动覆写"
              value={(
                <span className="reference-override-item" data-data-dir-override="true">
                  <code className="reference-override-value">{status.dataDirOverride}</code>
                  {status.dataDirOverrideSource ? (
                    <span className="reference-pill reference-pill-warning">
                      {formatOverrideSource(status.dataDirOverrideSource)}
                    </span>
                  ) : null}
                </span>
              )}
            />
          ) : null}
          {status?.configuredDataDir && !status.dataDirOverride ? (
            <FieldValue label="用户配置" value={status.configuredDataDir} />
          ) : null}
          <FieldValue label="可写状态" value={formatWritableStatus(status)} />
        </dl>
        <div className="reference-actions">
          <button
            type="button"
            onClick={() => { void onPickDataDir() }}
            disabled={busy || isLocked}
            title={lockMessage ?? undefined}
          >
            选择数据目录
          </button>
        </div>
        {lockMessage ? (
          <p className="reference-muted reference-footnote" data-data-dir-locked-hint="true">
            {lockMessage}
          </p>
        ) : null}
      </article>
    </div>
  )
}

export function SettingsPage(props: SettingsPageProps) {
  const {
    activeTab,
    onTabChange,
    launchInfo,
    activeOverrides,
    initialCommand,
    runtimeCommand,
    status,
    settings,
    message,
    health,
    client,
    phase,
    busy,
    themeSettings,
    themeDraft,
    wallpaperSettings,
    onThemeDraftChange,
    onCommitThemeSettings,
    onPreviewWallpaperSettings,
    onCommitWallpaperSettings,
    onMessageChange,
    onSaveSettings,
    onPickDataDir,
    onRestartBackend,
  } = props

  const renderPanel = (tab: SettingsTab, content: React.ReactNode) => (
    <div
      role="tabpanel"
      hidden={activeTab !== tab}
      id={`reference-settings-panel-${tab}`}
      aria-labelledby={`reference-settings-tab-${tab}`}
      className="reference-settings-panel"
    >
      {activeTab === tab ? content : null}
    </div>
  )

  return (
    <section className="reference-settings-page" aria-label="参考应用设置">
      <SettingsTabs items={SETTINGS_TABS} value={activeTab} onChange={onTabChange} ariaLabel="设置分类" />

      {renderPanel('overview', (
        <div className="reference-settings-stack">
          <ActiveOverridesPanel overrides={activeOverrides} />
          <article className="reference-panel">
            <h2>启动信息</h2>
            <dl>
              <FieldValue label="启动来源" value={launchInfo.launched ? 'FW launched' : 'Standalone'} />
              <FieldValue label="窗口模式" value={launchInfo.mode} />
              <FieldValue label="初始命令" value={initialCommand || '无'} />
              <FieldValue label="运行中命令" value={runtimeCommand || '无'} />
            </dl>
          </article>
        </div>
      ))}

      {renderPanel('theme', (
        <ColorThemeSettings
          settings={themeSettings}
          draft={themeDraft}
          busy={busy}
          onDraftChange={onThemeDraftChange}
          onCommitSettings={onCommitThemeSettings}
        />
      ))}

      {renderPanel('wallpaper', (
        <WallpaperSettings
          settings={wallpaperSettings}
          client={client}
          busy={busy}
          onPreviewSettings={onPreviewWallpaperSettings}
          onCommitSettings={onCommitWallpaperSettings}
        />
      ))}

      {renderPanel('data', (
        <DataDirPanel status={status} busy={busy} onPickDataDir={onPickDataDir} />
      ))}

      {renderPanel('backend', (
        <div className="reference-settings-stack">
          <article className="reference-panel">
            <h2>后台健康</h2>
            <div className={`reference-status-badge reference-status-${phase}`}>{formatBackendBadgeLabel(phase)}</div>
            <pre>{JSON.stringify(health, null, 2) || '后台连接中'}</pre>
            <div className="reference-actions">
              <button type="button" onClick={() => { void onRestartBackend() }} disabled={busy}>重启后台</button>
            </div>
          </article>
        </div>
      ))}

      {renderPanel('example', (
        <div className="reference-settings-stack">
          <article className="reference-panel">
            <h2>示例设置</h2>
            <label className="reference-field">
              <span>message</span>
              <input value={message} onChange={event => onMessageChange(event.target.value)} />
            </label>
            <div className="reference-actions">
              <button type="button" className="is-primary" onClick={() => { void onSaveSettings() }} disabled={!client || busy}>保存设置</button>
            </div>
            <p className="reference-muted reference-footnote">最后保存：{settings?.updatedAt || '尚未保存'}</p>
          </article>
        </div>
      ))}

      {renderPanel('components', <ComponentsDemoPanel />)}
    </section>
  )
}
