import type {
  DataDirStatus,
  DisplayOverrideEntry,
  DisplayOverrideSource,
  FwLaunchInfo,
} from './types'

export type TopbarOverrideBadge = {
  label: string
  tooltip: string
  count: number
}

const SOURCE_LABELS: Record<DisplayOverrideSource, string> = {
  cli: 'CLI 参数',
  env: '环境变量',
  launchFile: 'launch.local.json',
  userConfig: '用户配置',
}

export function formatOverrideSource(source: DisplayOverrideSource): string {
  return SOURCE_LABELS[source]
}

function normalizePathKey(raw: string): string {
  return raw.trim().replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase()
}

export function collectActiveOverrides(
  launchInfo: FwLaunchInfo,
  status: DataDirStatus | null,
): DisplayOverrideEntry[] {
  const items: DisplayOverrideEntry[] = []
  const launchOverrides = Array.isArray(launchInfo.overrides) ? launchInfo.overrides : []
  for (const entry of launchOverrides) {
    items.push({
      key: entry.key,
      label: entry.label,
      value: entry.value,
      source: entry.source,
    })
  }

  const hasLaunchDataOverride = items.some(item => item.key === 'dataDirOverride')
  if (!hasLaunchDataOverride && status?.dataDirOverride && status.dataDirOverrideSource) {
    items.push({
      key: 'dataDirOverride',
      label: '实例数据根目录',
      value: status.dataDirOverride,
      source: status.dataDirOverrideSource,
    })
  } else if (
    !hasLaunchDataOverride &&
    status?.configuredDataDir &&
    normalizePathKey(status.configuredDataDir) !== normalizePathKey(status.defaultDataDir)
  ) {
    items.push({
      key: 'configuredDataDir',
      label: '自定义数据目录',
      value: status.configuredDataDir,
      source: 'userConfig',
    })
  }

  return items
}

export function buildTopbarOverrideBadge(
  overrides: ReadonlyArray<DisplayOverrideEntry>,
): TopbarOverrideBadge | null {
  if (overrides.length === 0) return null
  const lines = overrides.map(
    item => `${item.label}：${item.value}（${formatOverrideSource(item.source)}）`,
  )
  return {
    label: `非默认覆写 · ${overrides.length}`,
    tooltip: `当前存在 ${overrides.length} 项非默认覆写：\n${lines.join('\n')}`,
    count: overrides.length,
  }
}

export function isDataDirLockedByOverride(status: DataDirStatus | null): boolean {
  return Boolean(status?.dataDirOverride)
}

export function dataDirLockMessage(status: DataDirStatus | null): string | null {
  if (!status?.dataDirOverride) return null
  const source = status.dataDirOverrideSource
    ? formatOverrideSource(status.dataDirOverrideSource)
    : '启动覆写'
  return `当前数据目录受 ${source} 覆写锁定，禁止在运行中修改宿主数据目录配置。`
}

export function canPickDataDirInRuntime(
  tauriRuntime: boolean,
  status: DataDirStatus | null,
): boolean {
  return tauriRuntime && !isDataDirLockedByOverride(status)
}
