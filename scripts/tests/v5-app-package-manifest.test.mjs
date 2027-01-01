import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { existsSync } from 'node:fs'
import {
  V5_APP_MANIFEST_PATH,
  loadAppConfig,
  normalizeV5AppBuildConfig,
  normalizeV5AppManifest,
  rootDir,
} from '../lib/v5-app-package-manifest.mjs'

function sampleManifest(overrides = {}) {
  return {
    type: 'desktop-app',
    id: 'sample',
    name: 'sample',
    description: '样例',
    versionSource: 'version.json',
    package: { windowsExecutable: 'sample.exe', icon: 'assets/icon.svg' },
    commands: [],
    ...overrides,
  }
}

function sampleBuildConfig(releaseFiles = [{ from: 'target/release/sample.exe', to: 'sample.exe' }], stageDir = 'dist-app/v5-windows') {
  return {
    profiles: {
      release: {
        build: { command: 'pnpm', args: ['build'] },
        stageDir,
        files: releaseFiles,
      },
      dev: {
        build: { command: 'pnpm', args: ['build:dev'] },
        stageDir: 'dist-app/v5-windows-dev',
        files: [{ from: 'target/debug/sample.exe', to: 'sample.exe' }],
      },
    },
  }
}

test('应用清单源位于应用根目录且可完整装载', async () => {
  assert.equal(V5_APP_MANIFEST_PATH, path.join(rootDir, 'fw-app.json'))
  assert.equal(existsSync(V5_APP_MANIFEST_PATH), true)

  const config = await loadAppConfig()
  assert.equal(config.id, 'v5-reference-app-go')
  assert.equal(config.type, 'desktop-app')
  assert.equal(config.executable, 'v5-reference-app-go.exe')
  assert.equal(config.icon, 'assets/icon.svg')
  assert.equal(config.versionSource, 'src-tauri/tauri.conf.json')
  assert.deepEqual(config.reservedNameExemptions, [])
  assert.deepEqual(Object.keys(config.profiles).sort(), ['dev', 'release'])
  for (const profile of Object.values(config.profiles)) {
    assert.ok(profile.files.some(file => file.to === config.executable))
  }
})

test('清单拒绝非桌面类型', () => {
  assert.throws(
    () => normalizeV5AppManifest(
      sampleManifest({ type: 'service-app' }),
      { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
    ),
    /type 必须为 desktop-app/,
  )
})

test('清单与构建配置默认拒绝写入顶层保留目录（data / webview2 / package，大小写不敏感）', () => {
  for (const reserved of ['data', 'Data', 'webview2', 'WebView2', 'package', 'Package']) {
    assert.throws(
      () => normalizeV5AppManifest(
        sampleManifest({ package: { windowsExecutable: `${reserved}/sample.exe`, icon: 'assets/icon.svg' } }),
        { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
      ),
      /不允许写入保留目录/,
      `windowsExecutable 应拒绝保留目录 ${reserved}`,
    )

    assert.throws(
      () => normalizeV5AppManifest(
        sampleManifest({ package: { windowsExecutable: 'sample.exe', icon: `${reserved}/icon.svg` } }),
        { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
      ),
      /不允许写入保留目录/,
      `icon 应拒绝保留目录 ${reserved}`,
    )

    assert.throws(
      () => normalizeV5AppBuildConfig(
        sampleBuildConfig([{ from: 'target/release/sample.exe', to: `${reserved}/sample.exe` }]),
        { buildPath: 'fw-app.build.json' },
      ),
      /不允许写入保留目录/,
      `files.to 应拒绝保留目录 ${reserved}`,
    )
  }
})

test('stageDir 拒绝以保留目录名结尾（data / webview2 / package）', () => {
  for (const reserved of ['data', 'webview2', 'package', 'Package']) {
    assert.throws(
      () => normalizeV5AppBuildConfig(
        sampleBuildConfig([{ from: 'target/release/sample.exe', to: 'sample.exe' }], `dist-app/${reserved}`),
        { buildPath: 'fw-app.build.json' },
      ),
      /不能以保留目录/,
    )
  }
})

test('清单支持 reservedNameExemptions 显式豁免对应保留目录，且仍拒绝未豁免目录', () => {
  const exemptions = [{ name: 'data', reason: '应用只读运行资源目录' }]
  const manifest = normalizeV5AppManifest(
    sampleManifest({
      package: { windowsExecutable: 'sample.exe', icon: 'Data/icon.svg' },
      reservedNameExemptions: exemptions,
    }),
    { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
  )
  assert.deepEqual(manifest.reservedNameExemptions, exemptions)

  const buildConfig = normalizeV5AppBuildConfig(
    sampleBuildConfig([
      { from: 'target/release/sample.exe', to: 'sample.exe' },
      { from: 'target/release/runtime-assets', to: 'data/runtime-assets' },
    ]),
    { buildPath: 'fw-app.build.json', reservedNameExemptions: manifest.reservedNameExemptions },
  )
  assert.equal(buildConfig.profiles.release.files[1].to, 'data/runtime-assets')

  assert.throws(
    () => normalizeV5AppBuildConfig(
      sampleBuildConfig([
        { from: 'target/release/sample.exe', to: 'sample.exe' },
        { from: 'target/release/cache', to: 'webview2/cache' },
      ]),
      { buildPath: 'fw-app.build.json', reservedNameExemptions: manifest.reservedNameExemptions },
    ),
    /不允许写入保留目录/,
  )
})

test('reservedNameExemptions 严格校验结构、必填项、路径段与重复项', () => {
  const cases = [
    ['data', /必须是数组/],
    [{ name: 'data', reason: 'not array' }, /必须是数组/],
    [['data'], /必须是对象/],
    [[{ name: 'data', reason: 'ok', extra: true }], /不是受支持字段/],
    [[{ reason: 'missing name' }], /\.name 不能为空/],
    [[{ name: '   ', reason: 'blank name' }], /\.name 不能为空/],
    [[{ name: 123, reason: 'non string' }], /\.name 必须是字符串/],
    [[{ name: 'data' }], /\.reason 不能为空/],
    [[{ name: 'data', reason: '   ' }], /\.reason 不能为空/],
    [[{ name: 'data', reason: 456 }], /\.reason 必须是字符串/],
    [[{ name: '.', reason: 'dot' }], /必须是单个目录名/],
    [[{ name: '..', reason: 'dotdot' }], /必须是单个目录名/],
    [[{ name: 'data/sub', reason: 'slash' }], /必须是单个目录名/],
    [[{ name: 'data\\sub', reason: 'backslash' }], /必须是单个目录名/],
    [[{ name: 'data', reason: 'first' }, { name: 'DATA', reason: 'dup' }], /\.name 重复/],
    [[{ name: 'a'.repeat(65), reason: 'too long name' }], /\.name 长度不能超过 64/],
    [[{ name: 'data', reason: 'r'.repeat(241) }], /\.reason 长度不能超过 240/],
  ]

  for (const [badValue, expectedPattern] of cases) {
    assert.throws(
      () => normalizeV5AppManifest(
        sampleManifest({ reservedNameExemptions: badValue }),
        { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
      ),
      expectedPattern,
      `预期拒绝非法 reservedNameExemptions: ${JSON.stringify(badValue)}`,
    )
  }

  // 边界长度（name=64、reason=240）应合法通过
  const boundaryExemption = [{ name: 'a'.repeat(64), reason: 'r'.repeat(240) }]
  const accepted = normalizeV5AppManifest(
    sampleManifest({ reservedNameExemptions: boundaryExemption }),
    { appDir: 'C:/sample', expectedId: 'sample', manifestPath: 'fw-app.json' },
  )
  assert.deepEqual(accepted.reservedNameExemptions, boundaryExemption)
})

test('构建配置缺少 profile 时快速失败', () => {
  assert.throws(
    () => normalizeV5AppBuildConfig(
      {
        profiles: {
          release: {
            build: { command: 'pnpm', args: ['build'] },
            stageDir: 'dist-app/v5-windows',
            files: [{ from: 'target/release/app.exe', to: 'app.exe' }],
          },
        },
      },
      { buildPath: 'fw-app.build.json' },
    ),
    /profiles\.dev 缺失/,
  )
})
