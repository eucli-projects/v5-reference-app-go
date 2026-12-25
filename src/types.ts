export type BackendPhase = 'starting' | 'ready' | 'failed'

export type LaunchOverrideSource = 'cli' | 'env' | 'launchFile'

export type DisplayOverrideSource = LaunchOverrideSource | 'userConfig'

export type LaunchOverrideEntry = {
  key: 'instance' | 'dataDirOverride' | 'backendPort' | 'cdpPort'
  label: string
  value: string
  source: LaunchOverrideSource
}

export type DisplayOverrideEntry = {
  key: LaunchOverrideEntry['key'] | 'configuredDataDir'
  label: string
  value: string
  source: DisplayOverrideSource
}

export type FwLaunchInfo = {
  launched: boolean
  standalone: boolean
  mode: string
  overrides: LaunchOverrideEntry[]
}

export type DataDirStatus = {
  dataDir: string
  defaultDataDir: string
  configuredDataDir?: string | null
  dataDirOverride?: string | null
  dataDirOverrideSource?: LaunchOverrideSource | null
  writable: boolean
  error?: string | null
}

export type ReferenceSettings = {
  schemaVersion: number
  dataVersion: number
  message: string
  theme?: unknown
  wallpaper?: unknown
  updatedAt: string
}

export type DirectClient = {
  request<T>(method: string, params?: unknown): Promise<T>
  close(): void
}

export const DEFAULT_LAUNCH_INFO: FwLaunchInfo = {
  launched: false,
  standalone: true,
  mode: 'standalone',
  overrides: [],
}
