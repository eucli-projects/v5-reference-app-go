import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ensurePngDimensions } from '../lib/v5-app-icons.mjs'
import { checkV5AppVersion } from '../lib/v5-app-versioning.mjs'
import {
  TEMPLATE_APP_ID,
  initFromV5Template,
  resolveInitConfig,
} from '../lib/v5-template-init.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const CUSTOM_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Aurora Pilot">',
  '  <rect x="6" y="6" width="52" height="52" rx="14" fill="#D498AD" />',
  '  <path d="M18 42L32 18L46 42H18Z" fill="none" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round" />',
  '</svg>',
].join('\n')

const SKIP_COPY_DIRS = new Set(['.git', 'node_modules', 'target', 'dist', 'dist-app', '.tmp'])

async function copyTemplateSnapshot(sourceDir, destDir) {
  await fs.mkdir(destDir, { recursive: true })
  const entries = await fs.readdir(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    if (SKIP_COPY_DIRS.has(entry.name)) continue
    const src = path.join(sourceDir, entry.name)
    const dst = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      await copyTemplateSnapshot(src, dst)
    } else if (entry.isFile()) {
      await fs.copyFile(src, dst)
    }
  }
}

test('resolveInitConfig 强制要求传入合法 SVG 与必填身份项，并派生清晰默认值', () => {
  assert.throws(
    () =>
      resolveInitConfig({
        id: 'aurora-pilot',
        name: 'Aurora Pilot',
        vitePort: 1488,
        cdpPort: 10088,
      }),
    /SVG/,
  )
  assert.throws(
    () =>
      resolveInitConfig({
        id: TEMPLATE_APP_ID,
        name: 'Aurora Pilot',
        vitePort: 1488,
        cdpPort: 10088,
        svg: CUSTOM_SVG,
      }),
    /不能沿用模板默认/,
  )
  assert.throws(
    () =>
      resolveInitConfig({
        id: 'Bad_ID',
        name: 'Aurora Pilot',
        vitePort: 1488,
        cdpPort: 10088,
        svg: CUSTOM_SVG,
      }),
    /kebab-case/,
  )
  assert.throws(
    () =>
      resolveInitConfig({
        id: 'aurora-pilot',
        name: 'Aurora Pilot',
        vitePort: 1488,
        cdpPort: 1488,
        svg: CUSTOM_SVG,
      }),
    /不能相同/,
  )
  assert.throws(
    () =>
      resolveInitConfig({
        id: 'aurora-pilot',
        name: 'Aurora Pilot',
        vitePort: 1488,
        cdpPort: 10088,
        rpcPrefix: 'reference',
        svg: CUSTOM_SVG,
      }),
    /reference/,
  )

  const resolved = resolveInitConfig({
    id: 'aurora-pilot',
    name: 'Aurora Pilot',
    vitePort: 1488,
    cdpPort: 10088,
    svg: CUSTOM_SVG,
  })
  assert.equal(resolved.id, 'aurora-pilot')
  assert.equal(resolved.name, 'Aurora Pilot')
  assert.equal(resolved.identifier, 'com.fastwindow.aurorapilot')
  assert.equal(resolved.envPrefix, 'AURORA_PILOT')
  assert.equal(resolved.rpcPrefix, 'aurorapilot')
  assert.equal(resolved.cssPrefix, 'aurora-pilot')
  assert.equal(resolved.devEndpoint, '/__aurora_pilot_dev_endpoint')
  assert.equal(resolved.version, '0.1.0')
  assert.equal(resolved.vitePort, 1488)
  assert.equal(resolved.cdpPort, 10088)
  assert.equal(resolved.svg, `${CUSTOM_SVG}\n`)
})

test('initFromV5Template 拒绝在已初始化的下游仓重复执行，dry-run 不落盘', async t => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-template-init-guard-'))
  t.after(() => fs.rm(tmpRoot, { recursive: true, force: true }))

  await copyTemplateSnapshot(REPO_ROOT, tmpRoot)
  const config = resolveInitConfig({
    id: 'aurora-pilot',
    name: 'Aurora Pilot',
    vitePort: 1488,
    cdpPort: 10088,
    svg: CUSTOM_SVG,
  })

  const pkgBefore = await fs.readFile(path.join(tmpRoot, 'package.json'), 'utf8')
  const dry = await initFromV5Template({
    targetDir: tmpRoot,
    config,
    dryRun: true,
    rasterize: async () => {
      throw new Error('dry-run must not rasterize')
    },
  })
  assert.equal(dry.dryRun, true)
  assert.ok(dry.updatedFiles.length > 20)
  assert.equal(await fs.readFile(path.join(tmpRoot, 'package.json'), 'utf8'), pkgBefore)

  // 伪造已初始化的 eucli-templates.json，断言防误覆写守卫拦截
  await fs.writeFile(
    path.join(tmpRoot, 'eucli-templates.json'),
    `${JSON.stringify({ schemaVersion: 1, templates: { 'v5-reference-app-go': '0.5.0' } }, null, 2)}\n`,
    'utf8',
  )
  await assert.rejects(
    () => initFromV5Template({ targetDir: tmpRoot, config, dryRun: true }),
    /sync-app-icons/,
  )
})

test('initFromV5Template 端到端一键改写完整模板副本、自动生成 6 份图标并跑通双 Go 模块单测', async t => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-template-init-e2e-'))
  t.after(() => fs.rm(tmpRoot, { recursive: true, force: true }))

  await copyTemplateSnapshot(REPO_ROOT, tmpRoot)
  const templateManifestBefore = JSON.parse(
    await fs.readFile(path.join(tmpRoot, 'eucli-templates.json'), 'utf8'),
  )
  const originalIconPng = await fs.readFile(path.join(tmpRoot, 'src-tauri', 'icons', 'icon.png'))

  const config = resolveInitConfig({
    id: 'aurora-pilot',
    name: 'Aurora Pilot',
    description: '极光导航测试应用',
    vitePort: 1488,
    cdpPort: 10088,
    rpcPrefix: 'aurora',
    cssPrefix: 'aurora',
    svg: CUSTOM_SVG,
  })

  const result = await initFromV5Template({
    targetDir: tmpRoot,
    config,
    dryRun: false,
  })
  assert.equal(result.dryRun, false)
  assert.equal(result.residualTemplateHits.length, 0)

  // 1. 版本统一收口到 0.1.0，且 eucli-templates.json 移除 self 并记录上游模板版本
  const versionCheck = await checkV5AppVersion({ appDir: tmpRoot })
  assert.equal(versionCheck.currentVersion, '0.1.0')
  assert.equal(versionCheck.cargoPackageName, 'aurora-pilot')

  const templatesAfter = JSON.parse(
    await fs.readFile(path.join(tmpRoot, 'eucli-templates.json'), 'utf8'),
  )
  assert.equal(templatesAfter.self, undefined)
  assert.equal(templatesAfter.templates['v5-reference-app-go'], templateManifestBefore.self.version)
  assert.equal(templatesAfter.templates['eucli-repo-base'], templateManifestBefore.templates['eucli-repo-base'])
  assert.equal(templatesAfter.templates['eucli-test-base'], templateManifestBefore.templates['eucli-test-base'])

  // 2. fw-app.json、tauri.conf*.json、verify-app-testdata 全部精准切换
  const fwApp = JSON.parse(await fs.readFile(path.join(tmpRoot, 'fw-app.json'), 'utf8'))
  assert.equal(fwApp.id, 'aurora-pilot')
  assert.equal(fwApp.name, 'Aurora Pilot')
  assert.equal(fwApp.description, '极光导航测试应用')
  assert.equal(fwApp.package.windowsExecutable, 'aurora-pilot.exe')

  const tauriConf = JSON.parse(await fs.readFile(path.join(tmpRoot, 'src-tauri', 'tauri.conf.json'), 'utf8'))
  assert.equal(tauriConf.identifier, 'com.fastwindow.aurorapilot')
  assert.equal(tauriConf.build.devUrl, 'http://127.0.0.1:1488')
  const tauriDevConf = JSON.parse(await fs.readFile(path.join(tmpRoot, 'src-tauri', 'tauri.conf.dev.json'), 'utf8'))
  assert.equal(tauriDevConf.identifier, 'com.fastwindow.aurorapilot.dev')
  assert.ok(tauriDevConf.app.windows[0].additionalBrowserArgs.includes('--remote-debugging-port=10088'))

  const testdataRun = await fs.readFile(
    path.join(tmpRoot, '.dev-tools', 'general-verification-tools', 'verify-app-testdata', 'run.mjs'),
    'utf8',
  )
  assert.ok(testdataRun.includes("const RPC_PREFIX = 'aurora'"))
  assert.ok(testdataRun.includes("const DEV_ENDPOINT_ROUTE = '/__aurora_pilot_dev_endpoint'"))

  // 3. SVG 与全部 6 份桌面图标已重新生成并与模板旧图不同
  assert.equal(await fs.readFile(path.join(tmpRoot, 'assets', 'icon.svg'), 'utf8'), `${CUSTOM_SVG}\n`)
  const newIconPng = await fs.readFile(path.join(tmpRoot, 'src-tauri', 'icons', 'icon.png'))
  ensurePngDimensions(newIconPng, 512, 'icon.png')
  assert.equal(newIconPng.equals(originalIconPng), false, '新生成的 icon.png 必须不同于模板原图')

  // 4. 改名后的 backend-go 与 .dev-tools 两个 Go 模块必须零报错编译并通过全部单测
  const goBackend = spawnSync('go', ['-C', 'backend-go', 'test', '-count=1', './...'], {
    cwd: tmpRoot,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(goBackend.status, 0, `customized backend-go test failed:\n${goBackend.stderr || goBackend.stdout}`)

  const goDevtools = spawnSync('go', ['-C', '.dev-tools', 'test', '-count=1', './...'], {
    cwd: tmpRoot,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(goDevtools.status, 0, `customized .dev-tools test failed:\n${goDevtools.stderr || goDevtools.stdout}`)
})

test('CLI 入口 init-from-template.mjs 与 sync-app-icons.mjs 支持 --help、缺 SVG 快速失败与 --dry-run JSON 输出', () => {
  const initHelp = spawnSync(process.execPath, ['scripts/init-from-template.mjs', '--help'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
  })
  assert.equal(initHelp.status, 0)
  assert.ok(initHelp.stdout.includes('--svg'))

  const missingSvg = spawnSync(
    process.execPath,
    [
      'scripts/init-from-template.mjs',
      '--id',
      'aurora-pilot',
      '--name',
      'Aurora Pilot',
      '--vite-port',
      '1488',
      '--cdp-port',
      '10088',
      '--dry-run',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
  )
  assert.notEqual(missingSvg.status, 0)
  assert.ok(missingSvg.stderr.includes('SVG'))

  const dryRunCli = spawnSync(
    process.execPath,
    [
      'scripts/init-from-template.mjs',
      '--id',
      'aurora-pilot',
      '--name',
      'Aurora Pilot',
      '--vite-port',
      '1488',
      '--cdp-port',
      '10088',
      '--svg',
      CUSTOM_SVG,
      '--dry-run',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
  )
  assert.equal(dryRunCli.status, 0, dryRunCli.stderr)
  const payload = JSON.parse(dryRunCli.stdout)
  assert.equal(payload.dryRun, true)
  assert.equal(payload.config.id, 'aurora-pilot')
  assert.equal(payload.iconFiles.length, 7)

  const iconDry = spawnSync(
    process.execPath,
    ['scripts/sync-app-icons.mjs', '--svg', CUSTOM_SVG, '--dry-run'],
    { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true },
  )
  assert.equal(iconDry.status, 0, iconDry.stderr)
  const iconPayload = JSON.parse(iconDry.stdout)
  assert.equal(iconPayload.dryRun, true)
  assert.equal(iconPayload.files.length, 7)
})
