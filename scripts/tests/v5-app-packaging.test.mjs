import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { inflateRawSync } from 'node:zlib'
import {
  buildV5AppPackage,
  stageV5AppPackage,
  syncV5AppExecutable,
} from '../lib/v5-app-packaging.mjs'
import { copySilentAppDir } from '../launch-desktop-silent.mjs'

const ZIP_EOCD_SIG = 0x06054b50
const ZIP_CEN_SIG = 0x02014b50
const ZIP_LOC_SIG = 0x04034b50

async function listZipEntries(zipPath) {
  const buf = await fs.readFile(zipPath)
  let eocdOffset = -1
  for (let offset = buf.length - 22; offset >= Math.max(0, buf.length - 22 - 0xffff); offset -= 1) {
    if (buf.readUInt32LE(offset) === ZIP_EOCD_SIG) {
      eocdOffset = offset
      break
    }
  }
  assert.notEqual(eocdOffset, -1, 'ZIP 缺少 EOCD 记录')

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  let cursor = buf.readUInt32LE(eocdOffset + 16)
  const entries = new Map()

  for (let index = 0; index < totalEntries; index += 1) {
    assert.equal(buf.readUInt32LE(cursor), ZIP_CEN_SIG, 'ZIP 中央目录记录签名不合法')
    const method = buf.readUInt16LE(cursor + 10)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')

    assert.equal(buf.readUInt32LE(localOffset), ZIP_LOC_SIG, 'ZIP 本地头签名不合法')
    const localNameLen = buf.readUInt16LE(localOffset + 26)
    const localExtraLen = buf.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const rawData = buf.subarray(dataStart, dataStart + compressedSize)
    const content = method === 0 ? rawData : inflateRawSync(rawData)

    entries.set(name, content)
    cursor += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function createFixtureApp({
  exeContent = 'exe-v1',
  sidecarContent = 'sidecar-v1',
  iconContent = '<svg xmlns="http://www.w3.org/2000/svg"/>',
  version = '1.2.3',
  extraFiles = [],
  reservedNameExemptions = [],
  extraInputs = {},
} = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-flat-packaging-test-'))
  await fs.mkdir(path.join(root, 'inputs', 'assets'), { recursive: true })
  await fs.writeFile(path.join(root, 'version.json'), JSON.stringify({ version }), 'utf8')
  await fs.writeFile(path.join(root, 'inputs', 'sample.exe'), exeContent, 'utf8')
  await fs.writeFile(path.join(root, 'inputs', 'sample-backend.exe'), sidecarContent, 'utf8')
  await fs.writeFile(path.join(root, 'inputs', 'assets', 'icon.svg'), iconContent, 'utf8')

  for (const [rel, body] of Object.entries(extraInputs)) {
    const abs = path.join(root, rel)
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, body, 'utf8')
  }

  const baseFiles = [
    { from: 'inputs/sample.exe', to: 'sample.exe' },
    { from: 'inputs/sample-backend.exe', to: 'sample-backend.exe' },
    { from: 'inputs/assets', to: 'assets' },
    ...extraFiles,
  ]

  const config = {
    appDir: root,
    manifestPath: path.join(root, 'fw-app.json'),
    buildPath: path.join(root, 'fw-app.build.json'),
    type: 'desktop-app',
    id: 'sample-app',
    name: 'Sample App',
    description: '扁平便携包测试应用',
    versionSource: 'version.json',
    executable: 'sample.exe',
    icon: 'assets/icon.svg',
    commands: [{ id: 'open', title: '打开' }],
    reservedNameExemptions,
    profiles: {
      release: {
        buildCommand: { command: 'node', args: ['-e', 'process.exit(0)'] },
        stageDir: 'dist-app/v5-windows',
        files: baseFiles,
      },
      dev: {
        buildCommand: { command: 'node', args: ['-e', 'process.exit(0)'] },
        stageDir: 'dist-app/v5-windows-dev',
        files: baseFiles,
      },
    },
  }

  return { root, config }
}

test('stageV5AppPackage 采用扁平布局直接落入 stageDir，绝不嵌套 package 子目录', async () => {
  const { root, config } = await createFixtureApp()
  try {
    const result = await stageV5AppPackage(config, {
      noBuild: true,
      validateArtifacts: false,
    })

    const expectedStageDir = path.join(root, 'dist-app', 'v5-windows')
    assert.equal(result.stageDir, expectedStageDir)
    assert.equal('packageDir' in result, false, '扁平布局不应再返回旧的 packageDir 字段')
    assert.equal(result.executablePath, path.join(expectedStageDir, 'sample.exe'))
    assert.equal(result.manifestPath, path.join(expectedStageDir, 'fw-app.json'))

    assert.equal(await fs.readFile(path.join(expectedStageDir, 'sample.exe'), 'utf8'), 'exe-v1')
    assert.equal(await fs.readFile(path.join(expectedStageDir, 'sample-backend.exe'), 'utf8'), 'sidecar-v1')
    assert.equal(await fs.readFile(path.join(expectedStageDir, 'assets', 'icon.svg'), 'utf8'), '<svg xmlns="http://www.w3.org/2000/svg"/>')

    const manifest = JSON.parse(await fs.readFile(result.manifestPath, 'utf8'))
    assert.equal(manifest.id, 'sample-app')
    assert.equal(manifest.version, '1.2.3')
    assert.equal(manifest.package.windowsExecutable, 'sample.exe')
    assert.equal(Object.hasOwn(manifest, 'reservedNameExemptions'), false, '未声明豁免时不应写入 reservedNameExemptions 键')

    await assert.rejects(() => fs.access(path.join(expectedStageDir, 'package')))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('重复 stageV5AppPackage 逐文件覆盖更新，完整保留已有用户 data/、webview2/ 与运行态文件', async () => {
  const { root, config } = await createFixtureApp({ exeContent: 'exe-v1' })
  try {
    const stageDir = path.join(root, 'dist-app', 'v5-windows')
    await stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir })

    // 模拟用户在扁平目录中直接运行后产生的运行态数据与本机配置
    await fs.mkdir(path.join(stageDir, 'data', 'nested'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'data', 'settings.json'), '{"theme":"rose"}', 'utf8')
    await fs.writeFile(path.join(stageDir, 'data', 'nested', 'notes.txt'), 'user-notes', 'utf8')
    await fs.mkdir(path.join(stageDir, 'webview2', 'EBWebView'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'webview2', 'EBWebView', 'cache.bin'), 'webview-cache', 'utf8')
    await fs.writeFile(path.join(stageDir, 'window-bounds.json'), '{"width":1200}', 'utf8')
    await fs.writeFile(path.join(stageDir, 'launch.local.json'), '{"instance":"dev-1"}', 'utf8')

    // 更新构建输入再次 stage
    await fs.writeFile(path.join(root, 'inputs', 'sample.exe'), 'exe-v2', 'utf8')
    await stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir })

    assert.equal(await fs.readFile(path.join(stageDir, 'sample.exe'), 'utf8'), 'exe-v2')
    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'settings.json'), 'utf8'), '{"theme":"rose"}')
    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'nested', 'notes.txt'), 'utf8'), 'user-notes')
    assert.equal(await fs.readFile(path.join(stageDir, 'webview2', 'EBWebView', 'cache.bin'), 'utf8'), 'webview-cache')
    assert.equal(await fs.readFile(path.join(stageDir, 'window-bounds.json'), 'utf8'), '{"width":1200}')
    assert.equal(await fs.readFile(path.join(stageDir, 'launch.local.json'), 'utf8'), '{"instance":"dev-1"}')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('buildV5AppPackage 产出扁平纯净 ZIP：不混入 stageDir 已有用户 data/ 与 webview2/', async () => {
  const { root, config } = await createFixtureApp({ exeContent: 'exe-release' })
  try {
    const stageDir = path.join(root, 'dist-app', 'v5-windows')
    const outDir = path.join(root, 'out')

    await fs.mkdir(path.join(stageDir, 'data'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'data', 'user-secret.json'), '{"secret":true}', 'utf8')
    await fs.mkdir(path.join(stageDir, 'webview2'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'webview2', 'profile.db'), 'browser-state', 'utf8')
    await fs.writeFile(path.join(stageDir, 'window-bounds.json'), '{"x":10}', 'utf8')

    const result = await buildV5AppPackage(config, {
      noBuild: true,
      validateArtifacts: false,
      stageDir,
      outDir,
    })

    // stageDir 里的用户运行态完好保留
    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'user-secret.json'), 'utf8'), '{"secret":true}')
    assert.equal(await fs.readFile(path.join(stageDir, 'webview2', 'profile.db'), 'utf8'), 'browser-state')
    assert.equal(await fs.readFile(path.join(stageDir, 'window-bounds.json'), 'utf8'), '{"x":10}')

    // ZIP 内容完全扁平且绝对不含用户目录与旧 package/ 前缀
    const entries = await listZipEntries(result.zipPath)
    assert.deepEqual([...entries.keys()].sort(), [
      'assets/icon.svg',
      'fw-app.json',
      'sample-backend.exe',
      'sample.exe',
    ])
    assert.equal(entries.get('sample.exe').toString('utf8'), 'exe-release')
    const zippedManifest = JSON.parse(entries.get('fw-app.json').toString('utf8'))
    assert.equal(Object.hasOwn(zippedManifest, 'reservedNameExemptions'), false, '默认 ZIP 清单不应包含 reservedNameExemptions 键')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('打包阶段默认拦截未豁免顶层保留目录，且对 reservedNameExemptions 放行并保护已有用户文件', async () => {
  // 负向：未豁免直接写入 webview2 / data / package 均被打包阶段阻断
  for (const reserved of ['data', 'webview2', 'package']) {
    const { root, config } = await createFixtureApp({
      extraFiles: [{ from: 'inputs/runtime.bin', to: `${reserved}/runtime.bin` }],
      extraInputs: { 'inputs/runtime.bin': 'runtime-payload' },
    })
    try {
      const stageDir = path.join(root, 'dist-app', 'v5-windows')
      await assert.rejects(
        () => stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir }),
        /不允许包含未豁免的保留目录/,
      )
      await assert.rejects(() => fs.access(stageDir), '拦截失败时不应创建或污染 stageDir')
    } finally {
      await fs.rm(root, { recursive: true, force: true })
    }
  }

  // 正向：显式在 reservedNameExemptions 中声明豁免 data 后，合法落入 stageDir 与 ZIP，并保留 stageDir/data 中已有用户文件
  const { root, config } = await createFixtureApp({
    extraFiles: [{ from: 'inputs/runtime.bin', to: 'data/runtime.bin' }],
    extraInputs: { 'inputs/runtime.bin': 'runtime-payload-v1' },
    reservedNameExemptions: [{ name: 'data', reason: '应用必需的只读运行资源目录' }],
  })
  try {
    const stageDir = path.join(root, 'dist-app', 'v5-windows')
    const outDir = path.join(root, 'out')
    await fs.mkdir(path.join(stageDir, 'data'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'data', 'user-keep.txt'), 'keep-me', 'utf8')

    const result = await buildV5AppPackage(config, {
      noBuild: true,
      validateArtifacts: false,
      stageDir,
      outDir,
    })

    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'runtime.bin'), 'utf8'), 'runtime-payload-v1')
    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'user-keep.txt'), 'utf8'), 'keep-me')

    const expectedExemptions = [{ name: 'data', reason: '应用必需的只读运行资源目录' }]
    const stagedManifest = JSON.parse(await fs.readFile(path.join(stageDir, 'fw-app.json'), 'utf8'))
    assert.deepEqual(stagedManifest.reservedNameExemptions, expectedExemptions)

    const entries = await listZipEntries(result.zipPath)
    assert.equal(entries.get('data/runtime.bin')?.toString('utf8'), 'runtime-payload-v1')
    assert.equal(entries.has('data/user-keep.txt'), false, 'ZIP 不应混入 stageDir 中原有的用户文件')
    const zippedManifest = JSON.parse(entries.get('fw-app.json').toString('utf8'))
    assert.deepEqual(zippedManifest.reservedNameExemptions, expectedExemptions)

    // 同步入口 exe 在带 reservedNameExemptions 的目录上也能通过清单一致性校验
    await fs.writeFile(path.join(root, 'inputs', 'sample.exe'), 'exe-v2-exempted', 'utf8')
    await syncV5AppExecutable(config, { noBuild: true, validateArtifacts: false, stageDir })
    assert.equal(await fs.readFile(path.join(stageDir, 'sample.exe'), 'utf8'), 'exe-v2-exempted')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('逐文件覆盖遇目录/文件类型冲突时事务回滚，恢复旧文件且无临时目录残留', async () => {
  const { root, config } = await createFixtureApp({ exeContent: 'exe-v1', sidecarContent: 'sidecar-v1' })
  try {
    const stageDir = path.join(root, 'dist-app', 'v5-windows')
    await stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir })

    // 制造冲突：把目标 sample-backend.exe 换成目录，迫使覆盖中途失败
    await fs.rm(path.join(stageDir, 'sample-backend.exe'))
    await fs.mkdir(path.join(stageDir, 'sample-backend.exe'))
    await fs.writeFile(path.join(root, 'inputs', 'sample.exe'), 'exe-v2', 'utf8')

    await assert.rejects(
      () => stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir }),
      /拒绝覆盖/,
    )

    // sample.exe 必须回滚恢复为 exe-v1，而非留下半更新态 exe-v2
    assert.equal(await fs.readFile(path.join(stageDir, 'sample.exe'), 'utf8'), 'exe-v1')

    // stageDir 父目录下无残留 .tmp-* 临时目录
    const siblings = await fs.readdir(path.dirname(stageDir))
    assert.deepEqual(siblings.filter(name => name.startsWith('.tmp-')), [])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('syncV5AppExecutable 在扁平 stageDir 且共存用户 data/ 与 webview2/ 时可只更新入口 exe', async () => {
  const { root, config } = await createFixtureApp({ exeContent: 'exe-v1' })
  try {
    const stageDir = path.join(root, 'dist-app', 'v5-windows')
    await stageV5AppPackage(config, { noBuild: true, validateArtifacts: false, stageDir })

    await fs.mkdir(path.join(stageDir, 'data'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'data', 'settings.json'), '{"ok":1}', 'utf8')
    await fs.mkdir(path.join(stageDir, 'webview2'), { recursive: true })
    await fs.writeFile(path.join(stageDir, 'webview2', 'state.bin'), 'alive', 'utf8')

    await fs.writeFile(path.join(root, 'inputs', 'sample.exe'), 'exe-v2-hot', 'utf8')
    const result = await syncV5AppExecutable(config, {
      noBuild: true,
      validateArtifacts: false,
      stageDir,
    })

    assert.equal(result.stageDir, stageDir)
    assert.equal('packageDir' in result, false)
    assert.equal(result.executablePath, path.join(stageDir, 'sample.exe'))
    assert.equal(await fs.readFile(path.join(stageDir, 'sample.exe'), 'utf8'), 'exe-v2-hot')
    assert.equal(await fs.readFile(path.join(stageDir, 'data', 'settings.json'), 'utf8'), '{"ok":1}')
    assert.equal(await fs.readFile(path.join(stageDir, 'webview2', 'state.bin'), 'utf8'), 'alive')
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})

test('copySilentAppDir 尊重 fw-app.json 的 reservedNameExemptions，同时跳过未豁免运行态条目', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-silent-copy-test-'))
  try {
    const src = path.join(root, 'staged')
    const dst = path.join(root, 'isolated')
    await fs.mkdir(path.join(src, 'data', 'bundle'), { recursive: true })
    await fs.mkdir(path.join(src, 'webview2'), { recursive: true })
    await fs.writeFile(path.join(src, 'v5-reference-app-go.exe'), 'exe', 'utf8')
    await fs.writeFile(
      path.join(src, 'fw-app.json'),
      JSON.stringify({
        id: 'sample',
        reservedNameExemptions: [{ name: 'DATA', reason: '应用只读运行资源目录' }],
      }),
      'utf8',
    )
    await fs.writeFile(path.join(src, 'data', 'bundle', 'assets.dat'), 'readonly-asset', 'utf8')
    await fs.writeFile(path.join(src, 'webview2', 'cache.bin'), 'cache', 'utf8')
    await fs.writeFile(path.join(src, 'window-bounds.json'), '{}', 'utf8')
    await fs.writeFile(path.join(src, 'single-instance.json'), '{}', 'utf8')
    await fs.writeFile(path.join(src, 'launch.local.json'), '{}', 'utf8')

    copySilentAppDir(src, dst)

    assert.equal(await fs.readFile(path.join(dst, 'v5-reference-app-go.exe'), 'utf8'), 'exe')
    assert.equal(await fs.readFile(path.join(dst, 'data', 'bundle', 'assets.dat'), 'utf8'), 'readonly-asset')
    await assert.rejects(() => fs.access(path.join(dst, 'webview2')))
    await assert.rejects(() => fs.access(path.join(dst, 'window-bounds.json')))
    await assert.rejects(() => fs.access(path.join(dst, 'single-instance.json')))
    await assert.rejects(() => fs.access(path.join(dst, 'launch.local.json')))
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
})
