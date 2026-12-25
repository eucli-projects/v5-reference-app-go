import { describe, expect, it } from 'vitest'
import {
  buildTopbarOverrideBadge,
  collectActiveOverrides,
  formatOverrideSource,
} from '../launchOverrides'
import { DEFAULT_LAUNCH_INFO, type DataDirStatus, type FwLaunchInfo } from '../types'

describe('非默认覆写可见性（规则 4）', () => {
  it('正常默认启动返回空覆写清单且顶栏零徽章噪音', () => {
    const status: DataDirStatus = {
      dataDir: 'D:\\Apps\\v5-reference-app-go\\data',
      defaultDataDir: 'D:\\Apps\\v5-reference-app-go\\data',
      configuredDataDir: null,
      dataDirOverride: null,
      dataDirOverrideSource: null,
      writable: true,
      error: null,
    }
    const items = collectActiveOverrides(DEFAULT_LAUNCH_INFO, status)
    expect(items).toEqual([])
    expect(buildTopbarOverrideBadge(items)).toBeNull()
  })

  it('存在启动覆写时保留真实默认目录并返回全部非默认覆写项及来源', () => {
    const launchInfo: FwLaunchInfo = {
      launched: false,
      standalone: true,
      mode: 'standalone',
      overrides: [
        { key: 'instance', label: '实例标识', value: 'iso-alpha', source: 'cli' },
        { key: 'dataDirOverride', label: '实例数据根目录', value: 'E:\\Temp\\iso-alpha', source: 'env' },
        { key: 'backendPort', label: '侧车端口', value: '20010', source: 'launchFile' },
        { key: 'cdpPort', label: 'CDP 调试端口', value: '20110', source: 'cli' },
      ],
    }
    const status: DataDirStatus = {
      dataDir: 'E:\\Temp\\iso-alpha\\data',
      defaultDataDir: 'D:\\Apps\\v5-reference-app-go\\data',
      configuredDataDir: null,
      dataDirOverride: 'E:\\Temp\\iso-alpha',
      dataDirOverrideSource: 'env',
      writable: true,
      error: null,
    }

    const items = collectActiveOverrides(launchInfo, status)
    expect(items).toHaveLength(4)
    expect(items.map(item => [item.key, item.source])).toEqual([
      ['instance', 'cli'],
      ['dataDirOverride', 'env'],
      ['backendPort', 'launchFile'],
      ['cdpPort', 'cli'],
    ])
    expect(formatOverrideSource('cli')).toBe('CLI 参数')
    expect(formatOverrideSource('env')).toBe('环境变量')
    expect(formatOverrideSource('launchFile')).toBe('launch.local.json')
    expect(formatOverrideSource('userConfig')).toBe('用户配置')

    const badge = buildTopbarOverrideBadge(items)
    expect(badge).not.toBeNull()
    expect(badge?.label).toContain('4')
    expect(badge?.tooltip).toContain('iso-alpha')
    expect(badge?.tooltip).toContain('E:\\Temp\\iso-alpha')
    expect(badge?.tooltip).toContain('CLI 参数')
    expect(badge?.tooltip).toContain('环境变量')
  })

  it('无启动覆写但用户手动切换了非默认数据目录时也会显式展示', () => {
    const status: DataDirStatus = {
      dataDir: 'D:\\CustomData',
      defaultDataDir: 'D:\\Apps\\v5-reference-app-go\\data',
      configuredDataDir: 'D:\\CustomData',
      dataDirOverride: null,
      dataDirOverrideSource: null,
      writable: true,
      error: null,
    }

    const items = collectActiveOverrides(DEFAULT_LAUNCH_INFO, status)
    expect(items).toEqual([
      {
        key: 'configuredDataDir',
        label: '自定义数据目录',
        value: 'D:\\CustomData',
        source: 'userConfig',
      },
    ])
    const badge = buildTopbarOverrideBadge(items)
    expect(badge?.label).toBe('非默认覆写 · 1')
  })
})
