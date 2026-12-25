import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createDirectClient, isTauriRuntime, readDevEndpoint } from './directClient'
import { AppFeedback, ToastProvider, useToast } from './feedback'
import {
  buildTopbarOverrideBadge,
  canPickDataDirInRuntime,
  collectActiveOverrides,
  isDataDirLockedByOverride,
} from './launchOverrides'
import { ReferenceTopbar } from './ReferenceTopbar'
import { installOverlayScrollbar, OverlayScrollbarViewport } from './scrollbar'
import { SettingsPage, type SettingsTab } from './SettingsPage'
import {
  ThemeStyle,
  defaultColorThemeSettings,
  normalizeColorThemeSettings,
  resolveColorThemePreview,
  type ColorThemeDraft,
  type ColorThemeSettingsModel,
} from './theme'
import type {
  BackendPhase,
  DataDirStatus,
  DirectClient,
  FwLaunchInfo,
  ReferenceSettings,
} from './types'
import { DEFAULT_LAUNCH_INFO } from './types'
import { installExternalLinkGuard } from './externalLinkGuard'
import {
  WallpaperBackdrop,
  defaultWallpaperSettings,
  normalizeWallpaperSettings,
  preloadWallpaperPresets,
  resolveActiveWallpaper,
  type WallpaperSettingsModel,
} from './wallpaper'
import './styles.css'

function currentAppWindow() {
  return isTauriRuntime() ? getCurrentWindow() : null
}

function errorMessage(error: unknown, fallback: string): string {
  return String((error as { message?: string })?.message || error || fallback)
}

function AppShell() {
  const toast = useToast()
  const [page, setPage] = React.useState<'home' | 'settings'>('home')
  const [settingsTab, setSettingsTab] = React.useState<SettingsTab>('overview')
  const [launchInfo, setLaunchInfo] = React.useState<FwLaunchInfo>(DEFAULT_LAUNCH_INFO)
  const [initialCommand, setInitialCommand] = React.useState<string | null>(null)
  const [runtimeCommand, setRuntimeCommand] = React.useState<string | null>(null)
  const [status, setStatus] = React.useState<DataDirStatus | null>(null)
  const [settings, setSettings] = React.useState<ReferenceSettings | null>(null)
  const [message, setMessage] = React.useState('')
  const [themeSettings, setThemeSettings] = React.useState<ColorThemeSettingsModel>(
    defaultColorThemeSettings,
  )
  const [themeDraft, setThemeDraft] = React.useState<ColorThemeDraft | null>(null)
  const [wallpaperSettings, setWallpaperSettings] = React.useState<WallpaperSettingsModel>(
    defaultWallpaperSettings,
  )
  const [health, setHealth] = React.useState<Record<string, unknown> | null>(null)
  const [client, setClient] = React.useState<DirectClient | null>(null)
  const [phase, setPhase] = React.useState<BackendPhase>('starting')
  const [busy, setBusy] = React.useState(false)
  const [connectionError, setConnectionError] = React.useState<string | null>(null)
  const readyRef = React.useRef(false)

  const markAppReady = React.useCallback(() => {
    if (readyRef.current) return
    readyRef.current = true
    if (!isTauriRuntime()) return
    void invoke('app_ready').catch(() => {})
  }, [])

  const refreshStatus = React.useCallback(async () => {
    if (!isTauriRuntime()) {
      const endpoint = await readDevEndpoint().catch(() => null)
      const next: DataDirStatus | null = endpoint
        ? {
            dataDir: endpoint.dataDir,
            defaultDataDir: endpoint.dataDir,
            configuredDataDir: null,
            dataDirOverride: null,
            dataDirOverrideSource: null,
            writable: true,
            error: null,
          }
        : null
      setStatus(next)
      return next
    }
    const next = await invoke<DataDirStatus>('data_dir_status').catch(() => null)
    setStatus(next)
    return next
  }, [])

  const applyLoadedSettings = React.useCallback(
    (nextSettings: ReferenceSettings, activeClient: DirectClient | null) => {
      const normalizedTheme = normalizeColorThemeSettings(nextSettings.theme)
      const normalizedWallpaper = normalizeWallpaperSettings(nextSettings.wallpaper)
      setSettings(nextSettings)
      setMessage(nextSettings.message)
      setThemeSettings(normalizedTheme)
      setThemeDraft(null)
      setWallpaperSettings(normalizedWallpaper)
      preloadWallpaperPresets(activeClient, normalizedWallpaper.presets)
    },
    [],
  )

  const connect = React.useCallback(async (options?: {
    restartBackend?: boolean
    successMessage?: string
  }) => {
    setBusy(true)
    setConnectionError(null)
    setPhase('starting')
    client?.close()
    setClient(null)
    try {
      if (options?.restartBackend && isTauriRuntime()) await invoke('restart_backend')
      const nextClient = await createDirectClient()
      const [nextSettings, nextHealth] = await Promise.all([
        nextClient.request<ReferenceSettings>('reference.settings.get'),
        nextClient.request<Record<string, unknown>>('reference.health'),
      ])
      setClient(nextClient)
      applyLoadedSettings(nextSettings, nextClient)
      setHealth(nextHealth)
      setPhase('ready')
      await refreshStatus()
      if (options?.successMessage) {
        toast.show(options.successMessage, 'success')
      }
    } catch (e) {
      setPhase('failed')
      setConnectionError(errorMessage(e, '启动 v5 reference Go 后台失败'))
      await refreshStatus()
    } finally {
      setBusy(false)
    }
  }, [applyLoadedSettings, client, refreshStatus, toast])

  React.useEffect(() => {
    markAppReady()
  }, [markAppReady])

  React.useEffect(() => {
    let cancelled = false
    void (async () => {
      const [nextLaunchInfo, nextInitialCommand] = isTauriRuntime()
        ? await Promise.all([
            invoke<FwLaunchInfo>('fw_launch_info').catch(() => DEFAULT_LAUNCH_INFO),
            invoke<string | null>('fw_initial_command').catch(() => null),
          ])
        : [DEFAULT_LAUNCH_INFO, null]
      if (cancelled) return
      setLaunchInfo(nextLaunchInfo)
      setInitialCommand(nextInitialCommand)
      await refreshStatus()
      if (!cancelled) await connect()
    })()
    return () => {
      cancelled = true
    }
  }, [])

  React.useEffect(() => {
    if (!isTauriRuntime()) return
    let unlisten: (() => void) | null = null
    let cancelled = false
    void listen<{ command?: string }>('fw-app-command', event => {
      const command = String(event.payload?.command || '').trim()
      if (command) setRuntimeCommand(command)
    })
      .then(nextUnlisten => {
        if (cancelled) nextUnlisten()
        else unlisten = nextUnlisten
      })
      .catch(() => {})
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])

  React.useEffect(() => () => client?.close(), [client])

  const saveSettings = React.useCallback(async () => {
    if (!client) return
    setBusy(true)
    try {
      const saved = await client.request<ReferenceSettings>('reference.settings.save', { message })
      setSettings(saved)
      setMessage(saved.message)
      toast.show('示例设置已保存', 'success')
    } catch (e) {
      toast.show(errorMessage(e, '保存设置失败'), 'error')
    } finally {
      setBusy(false)
    }
  }, [client, message, toast])

  const commitThemeSettings = React.useCallback(
    async (nextTheme: ColorThemeSettingsModel, toastMessage: string) => {
      const normalized = normalizeColorThemeSettings(nextTheme)
      setThemeSettings(normalized)
      if (!client) {
        toast.show(toastMessage, 'success')
        return
      }
      try {
        const saved = await client.request<ReferenceSettings>('reference.settings.save', {
          theme: normalized,
        })
        setSettings(saved)
        setThemeSettings(normalizeColorThemeSettings(saved.theme))
        toast.show(toastMessage, 'success')
      } catch (e) {
        toast.show(errorMessage(e, '保存配色主题失败'), 'error')
      }
    },
    [client, toast],
  )

  const commitWallpaperSettings = React.useCallback(
    async (nextWallpaper: WallpaperSettingsModel, toastMessage?: string) => {
      const normalized = normalizeWallpaperSettings(nextWallpaper)
      setWallpaperSettings(normalized)
      if (!client) {
        if (toastMessage) toast.show(toastMessage, 'success')
        return
      }
      try {
        const saved = await client.request<ReferenceSettings>('reference.settings.save', {
          wallpaper: normalized,
        })
        setSettings(saved)
        setWallpaperSettings(normalizeWallpaperSettings(saved.wallpaper))
        if (toastMessage) toast.show(toastMessage, 'success')
      } catch (e) {
        toast.show(errorMessage(e, '保存壁纸设置失败'), 'error')
      }
    },
    [client, toast],
  )

  const pickDataDir = React.useCallback(async () => {
    if (!isTauriRuntime() || isDataDirLockedByOverride(status)) return
    setBusy(true)
    try {
      const next = await invoke<DataDirStatus | null>('pick_data_dir')
      if (!next) return
      setStatus(next)
      await connect({ successMessage: '已切换数据目录并重新连接后台' })
    } catch (e) {
      setPhase('failed')
      setConnectionError(errorMessage(e, '切换数据目录失败'))
      await refreshStatus()
    } finally {
      setBusy(false)
    }
  }, [connect, refreshStatus, status])

  const openOverridesPanel = React.useCallback(() => {
    setSettingsTab('overview')
    setPage('settings')
  }, [])

  const restartBackend = React.useCallback(
    () => connect({ restartBackend: true, successMessage: '后台已重启并重新连接' }),
    [connect],
  )

  const activeOverrides = collectActiveOverrides(launchInfo, status)
  const overrideBadge = buildTopbarOverrideBadge(activeOverrides)
  const canPickDataDir = canPickDataDirInRuntime(isTauriRuntime(), status)
  const activeThemePreset = resolveColorThemePreview(themeSettings, themeDraft)
  const activeWallpaper = resolveActiveWallpaper(wallpaperSettings)
  const appStyle = activeWallpaper
    ? ({
        '--reference-topbar-live-opacity': `${wallpaperSettings.surface.topbarOpacity}%`,
        '--reference-topbar-live-blur': `${wallpaperSettings.surface.topbarBlur}px`,
      } as React.CSSProperties)
    : undefined

  return (
    <>
      <ThemeStyle preset={activeThemePreset} />
      <main
        className="reference-app"
        style={appStyle}
        data-backend-phase={phase}
        data-theme-preset={activeThemePreset.id}
        data-theme-mode={activeThemePreset.mode}
        data-wallpaper-active={String(Boolean(activeWallpaper))}
      >
        <WallpaperBackdrop settings={wallpaperSettings} />

        <ReferenceTopbar
          page={page}
          standalone={launchInfo.standalone}
          overrideBadge={overrideBadge}
          onBack={() => setPage('home')}
          onOpenSettings={() => setPage('settings')}
          onOpenOverrides={openOverridesPanel}
          onStartDragging={() => currentAppWindow()?.startDragging()}
          windowActions={{
            minimize: () => currentAppWindow()?.minimize(),
            toggleMaximize: () => currentAppWindow()?.toggleMaximize(),
            closeToTray: () => (isTauriRuntime() ? invoke('hide_to_tray') : undefined),
          }}
        />

        <div className="reference-content" data-area="content">
          {page === 'settings' ? (
            <SettingsPage
              activeTab={settingsTab}
              onTabChange={setSettingsTab}
              launchInfo={launchInfo}
              activeOverrides={activeOverrides}
              initialCommand={initialCommand}
              runtimeCommand={runtimeCommand}
              status={status}
              settings={settings}
              message={message}
              health={health}
              client={client}
              phase={phase}
              busy={busy}
              themeSettings={themeSettings}
              themeDraft={themeDraft}
              wallpaperSettings={wallpaperSettings}
              onThemeDraftChange={setThemeDraft}
              onCommitThemeSettings={commitThemeSettings}
              onPreviewWallpaperSettings={setWallpaperSettings}
              onCommitWallpaperSettings={commitWallpaperSettings}
              onMessageChange={setMessage}
              onSaveSettings={saveSettings}
              onPickDataDir={pickDataDir}
              onRestartBackend={restartBackend}
            />
          ) : null}
        </div>

        <AppFeedback
          phase={phase}
          connectionError={connectionError}
          canPickDataDir={canPickDataDir}
          onRetry={() => void restartBackend()}
          onPickDataDir={() => void pickDataDir()}
          onDismissConnectionError={() => setConnectionError(null)}
        />

        <OverlayScrollbarViewport />
      </main>
    </>
  )
}

function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  )
}

const host = document.getElementById('app')
if (host) {
  installExternalLinkGuard()
  installOverlayScrollbar()
  createRoot(host).render(<App />)
}
