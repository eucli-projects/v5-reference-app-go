import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { syncV5AppIcons, validateSvgSource } from './v5-app-icons.mjs'
import { assertSemverStrict, checkV5AppVersion } from './v5-app-versioning.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const defaultRepoRoot = path.resolve(__dirname, '..', '..')

export const TEMPLATE_APP_ID = 'v5-reference-app-go'
export const TEMPLATE_DISPLAY_NAME = 'v5 Reference App Go'
export const TEMPLATE_IDENTIFIER = 'com.fastwindow.v5referenceappgo'
export const TEMPLATE_ENV_PREFIX = 'V5_REFERENCE_APP_GO'
export const TEMPLATE_DEV_ENDPOINT = '/__v5_reference_app_go_dev_endpoint'
export const TEMPLATE_RPC_PREFIX = 'reference'
export const TEMPLATE_CSS_PREFIX = 'reference'
export const TEMPLATE_VITE_PORT = 1434
export const TEMPLATE_CDP_PORT = 10050

const KEBAB_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const IDENTIFIER_RE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/
const ENV_PREFIX_RE = /^[A-Z][A-Z0-9_]*$/
const RPC_PREFIX_RE = /^[a-z][a-z0-9_]*$/
const DEV_ENDPOINT_RE = /^\/__[a-z][a-z0-9_]*$/

const SKIP_DIRS = new Set(['.git', 'node_modules', 'target', 'dist', 'dist-app', '.tmp'])
const SKIP_FILES = new Set([
  'pnpm-lock.yaml',
  'CHANGELOG.md',
  'docs/template-guide.md',
  'eucli-templates.json',
  'assets/icon.svg',
  'scripts/init-from-template.mjs',
  'scripts/lib/v5-template-init.mjs',
  'scripts/tests/v5-template-init.test.mjs',
])

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.toml',
  '.yaml',
  '.yml',
  '.md',
  '.css',
  '.html',
  '.rs',
  '.go',
  '.mod',
  '.lock',
  '.txt',
  '.ps1',
  '.sh',
])

const VITE_PORT_FILES = new Set([
  'scripts/lib/launch-config.mjs',
  'scripts/tests/launch-config.test.mjs',
  'vite.config.ts',
  'src-tauri/tauri.conf.json',
  'src-tauri/tauri.conf.dev.json',
  '.dev-tools/general-verification-tools/verify-desktop-silent/verify-desktop-silent.test.mjs',
  'launch/README.md',
])

const CDP_PORT_FILES = new Set(['src-tauri/tauri.conf.dev.json'])

const VERSIONING_FIXTURE_PATH = 'scripts/tests/v5-app-versioning.test.mjs'
const VERSIONING_FIXTURE_MARKER = "templates: { 'eucli-repo-base': '0.1.0', 'v5-reference-app-go': '0.1.2' }"
const VERSIONING_FIXTURE_SENTINEL = '__PRESERVED_TEMPLATE_IMPRINT_FIXTURE__'

function parsePort(raw, label) {
  const value = Number(raw)
  if (!Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error(`${label} 必须是 1024..65535 的整数，收到：${String(raw)}`)
  }
  return value
}

function preserveLineEndings(original, updated) {
  const eol = original.includes('\r\n') ? '\r\n' : '\n'
  return updated.replace(/\r\n?/g, '\n').replace(/\n/g, eol)
}

export function resolveInitConfig(raw = {}) {
  const id = String(raw.id ?? '').trim()
  if (!id) throw new Error('必须提供新应用 ID（--id）')
  if (!KEBAB_ID_RE.test(id)) {
    throw new Error(`应用 ID 必须是小写 kebab-case（如 my-app），收到：${id}`)
  }
  if (id === TEMPLATE_APP_ID) {
    throw new Error(`应用 ID 不能沿用模板默认值 ${TEMPLATE_APP_ID}`)
  }

  const name = String(raw.name ?? '').trim()
  if (!name) throw new Error('必须提供新应用显示名称（--name）')
  if (name === TEMPLATE_DISPLAY_NAME) {
    throw new Error(`应用显示名称不能沿用模板默认值 ${TEMPLATE_DISPLAY_NAME}`)
  }

  const vitePort = parsePort(raw.vitePort, '--vite-port')
  const cdpPort = parsePort(raw.cdpPort, '--cdp-port')
  if (vitePort === cdpPort) {
    throw new Error(`--vite-port (${vitePort}) 与 --cdp-port (${cdpPort}) 不能相同`)
  }

  if (raw.svg === undefined || raw.svg === null || String(raw.svg).trim() === '') {
    throw new Error('必须传入新应用的 SVG 代码（--svg / --svg-file / --svg-stdin），拒绝沿用模板默认图标')
  }
  const svg = validateSvgSource(raw.svg)

  const compactId = id.replaceAll('-', '')
  const snakeId = id.replaceAll('-', '_')

  const description = String(raw.description ?? '').trim() || `${name}（Fast Window v5 桌面应用）`
  const identifier = String(raw.identifier ?? '').trim() || `com.fastwindow.${compactId}`
  if (!IDENTIFIER_RE.test(identifier)) {
    throw new Error(`桌面标识必须是反域名格式（如 com.fastwindow.${compactId}），收到：${identifier}`)
  }
  if (identifier === TEMPLATE_IDENTIFIER) {
    throw new Error(`桌面标识不能沿用模板默认值 ${TEMPLATE_IDENTIFIER}`)
  }

  const envPrefix = String(raw.envPrefix ?? '').trim() || snakeId.toUpperCase()
  if (!ENV_PREFIX_RE.test(envPrefix)) {
    throw new Error(`环境变量前缀必须是大写下划线格式（如 ${snakeId.toUpperCase()}），收到：${envPrefix}`)
  }
  if (envPrefix === TEMPLATE_ENV_PREFIX) {
    throw new Error(`环境变量前缀不能沿用模板默认值 ${TEMPLATE_ENV_PREFIX}`)
  }

  const rpcPrefix = String(raw.rpcPrefix ?? '').trim() || compactId
  if (!RPC_PREFIX_RE.test(rpcPrefix)) {
    throw new Error(`RPC 前缀必须是小写字母/数字/下划线（如 ${compactId}），收到：${rpcPrefix}`)
  }
  if (rpcPrefix === TEMPLATE_RPC_PREFIX) {
    throw new Error(`RPC 前缀不能沿用模板默认值 ${TEMPLATE_RPC_PREFIX}`)
  }

  const cssPrefix = String(raw.cssPrefix ?? '').trim() || id
  if (!KEBAB_ID_RE.test(cssPrefix)) {
    throw new Error(`CSS 变量前缀必须是小写 kebab-case（如 ${id}），收到：${cssPrefix}`)
  }
  if (cssPrefix === TEMPLATE_CSS_PREFIX) {
    throw new Error(`CSS 变量前缀不能沿用模板默认值 ${TEMPLATE_CSS_PREFIX}`)
  }

  const devEndpoint = String(raw.devEndpoint ?? '').trim() || `/__${snakeId}_dev_endpoint`
  if (!DEV_ENDPOINT_RE.test(devEndpoint)) {
    throw new Error(`开发桥接端点必须形如 /__${snakeId}_dev_endpoint，收到：${devEndpoint}`)
  }
  if (devEndpoint === TEMPLATE_DEV_ENDPOINT) {
    throw new Error(`开发桥接端点不能沿用模板默认值 ${TEMPLATE_DEV_ENDPOINT}`)
  }

  const version = assertSemverStrict(raw.version ?? '0.1.0', '--version').text

  return {
    id,
    name,
    description,
    identifier,
    envPrefix,
    rpcPrefix,
    cssPrefix,
    devEndpoint,
    vitePort,
    cdpPort,
    version,
    svg,
  }
}

function isTextFilePath(relPath) {
  const base = path.basename(relPath)
  if (base === '.gitleaks.toml' || base === '.golangci.yml' || base === '.gitattributes') return true
  return TEXT_EXTENSIONS.has(path.extname(base).toLowerCase())
}

async function collectRepoTextFiles(rootDir, currentDir = rootDir, out = []) {
  const entries = await fs.readdir(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await collectRepoTextFiles(rootDir, path.join(currentDir, entry.name), out)
      continue
    }
    if (!entry.isFile()) continue
    const fullPath = path.join(currentDir, entry.name)
    const relPath = path.relative(rootDir, fullPath).replaceAll('\\', '/')
    if (SKIP_FILES.has(relPath)) continue
    if (!isTextFilePath(relPath)) continue
    out.push({ relPath, fullPath })
  }
  return out
}

function replaceTextTokens(relPath, text, config) {
  let next = text
  const preserveFixture = relPath === VERSIONING_FIXTURE_PATH && next.includes(VERSIONING_FIXTURE_MARKER)
  if (preserveFixture) {
    next = next.replaceAll(VERSIONING_FIXTURE_MARKER, VERSIONING_FIXTURE_SENTINEL)
  }

  next = next
    .replaceAll(TEMPLATE_DEV_ENDPOINT, config.devEndpoint)
    .replaceAll(TEMPLATE_IDENTIFIER, config.identifier)
    .replaceAll(TEMPLATE_ENV_PREFIX, config.envPrefix)
    .replaceAll(TEMPLATE_DISPLAY_NAME, config.name)
    .replaceAll(TEMPLATE_APP_ID, config.id)
    .replaceAll('v5-ref-go-', `${config.id}-`)
    .replaceAll('v5-ref-', `${config.id}-`)
    .replaceAll(`const RPC_PREFIX = '${TEMPLATE_RPC_PREFIX}'`, `const RPC_PREFIX = '${config.rpcPrefix}'`)
    .replace(/(?<![A-Za-z0-9_-])reference\.(?=[a-z])/g, `${config.rpcPrefix}.`)
    .replaceAll(`--${TEMPLATE_CSS_PREFIX}-`, `--${config.cssPrefix}-`)

  if (VITE_PORT_FILES.has(relPath)) {
    next = next.replaceAll(String(TEMPLATE_VITE_PORT), String(config.vitePort))
  }
  if (CDP_PORT_FILES.has(relPath)) {
    next = next.replaceAll(String(TEMPLATE_CDP_PORT), String(config.cdpPort))
  }

  if (preserveFixture) {
    next = next.replaceAll(VERSIONING_FIXTURE_SENTINEL, VERSIONING_FIXTURE_MARKER)
  }
  return preserveLineEndings(text, next)
}

function updateFwAppManifest(text, config) {
  const manifest = JSON.parse(text)
  manifest.id = config.id
  manifest.name = config.name
  manifest.description = config.description
  if (manifest.package && typeof manifest.package === 'object') {
    manifest.package.windowsExecutable = `${config.id}.exe`
    manifest.package.icon = 'assets/icon.svg'
  }
  manifest.commands = [
    { id: `open-${config.id}`, title: `打开 ${config.name}` },
    { id: 'show-health', title: `查看 ${config.name} 健康状态` },
    { id: 'edit-settings', title: `打开 ${config.name} 设置` },
  ]
  return preserveLineEndings(text, `${JSON.stringify(manifest, null, 2)}\n`)
}

function updateTemplatesManifest(text) {
  const parsed = JSON.parse(text)
  const selfName = parsed?.self?.name
  const selfVersion = parsed?.self?.version
  if (selfName !== TEMPLATE_APP_ID || typeof selfVersion !== 'string' || !selfVersion.trim()) {
    throw new Error(
      `当前目录已不是未初始化的 ${TEMPLATE_APP_ID} 模板，拒绝重复覆写（若只需更新图标，请改用 node scripts/sync-app-icons.mjs）`,
    )
  }
  const templates = { ...(parsed.templates ?? {}), [TEMPLATE_APP_ID]: selfVersion.trim() }
  const next = {
    schemaVersion: parsed.schemaVersion ?? 1,
    templates,
  }
  return {
    templateVersion: selfVersion.trim(),
    updatedText: preserveLineEndings(text, `${JSON.stringify(next, null, 2)}\n`),
  }
}

function updateManifestVersionText(relPath, text, config) {
  if (
    relPath === 'package.json' ||
    relPath === 'src-tauri/tauri.conf.json' ||
    relPath === 'src-tauri/tauri.conf.dev.json'
  ) {
    return preserveLineEndings(
      text,
      text.replace(/^(\s*"version"\s*:\s*)"[^"]*"/m, `$1"${config.version}"`),
    )
  }
  if (relPath === 'src-tauri/Cargo.toml') {
    return preserveLineEndings(
      text,
      text.replace(/(^\[package\][\s\S]*?^\s*version\s*=\s*)"[^"]*"/m, `$1"${config.version}"`),
    )
  }
  if (relPath === 'src-tauri/Cargo.lock') {
    const escapedId = config.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(\\[\\[package\\]\\]\\r?\\nname = "${escapedId}"\\r?\\nversion = )"[^"]*"`)
    if (!re.test(text)) {
      throw new Error(`src-tauri/Cargo.lock 未找到改名后的包段落 ${config.id}`)
    }
    return preserveLineEndings(text, text.replace(re, `$1"${config.version}"`))
  }
  return text
}

const RESIDUAL_PATTERNS = Object.freeze([
  TEMPLATE_APP_ID,
  TEMPLATE_IDENTIFIER,
  TEMPLATE_ENV_PREFIX,
  TEMPLATE_DEV_ENDPOINT,
])

function scanResiduals(filesContentMap) {
  const hits = []
  for (const [relPath, text] of filesContentMap.entries()) {
    const candidate =
      relPath === VERSIONING_FIXTURE_PATH
        ? text.replaceAll(VERSIONING_FIXTURE_MARKER, '')
        : text
    for (const token of RESIDUAL_PATTERNS) {
      if (candidate.includes(token)) {
        hits.push({ file: relPath, token })
      }
    }
  }
  return hits
}

export async function initFromV5Template({
  targetDir = defaultRepoRoot,
  config,
  dryRun = false,
  rasterize,
} = {}) {
  const resolvedDir = path.resolve(targetDir)
  const resolvedConfig = resolveInitConfig(config)

  const templatesPath = path.join(resolvedDir, 'eucli-templates.json')
  const templatesRaw = await fs.readFile(templatesPath, 'utf8')
  const { templateVersion, updatedText: templatesUpdated } = updateTemplatesManifest(templatesRaw)

  const files = await collectRepoTextFiles(resolvedDir)
  const plannedWrites = new Map()
  const finalContents = new Map()

  plannedWrites.set('eucli-templates.json', {
    fullPath: templatesPath,
    content: templatesUpdated,
  })

  for (const { relPath, fullPath } of files) {
    const original = await fs.readFile(fullPath, 'utf8')
    let updated = replaceTextTokens(relPath, original, resolvedConfig)
    if (relPath === 'fw-app.json') {
      updated = updateFwAppManifest(updated, resolvedConfig)
    }
    updated = updateManifestVersionText(relPath, updated, resolvedConfig)
    finalContents.set(relPath, updated)
    if (updated !== original) {
      plannedWrites.set(relPath, { fullPath, content: updated })
    }
  }

  const residualTemplateHits = scanResiduals(finalContents)
  if (residualTemplateHits.length > 0) {
    const sample = residualTemplateHits
      .slice(0, 8)
      .map(item => `${item.file} (${item.token})`)
      .join('、')
    throw new Error(`模板替换后仍有残留标识：${sample}`)
  }

  const updatedFiles = Array.from(plannedWrites.keys()).sort()
  if (dryRun) {
    const iconPreview = await syncV5AppIcons({
      appDir: resolvedDir,
      svgText: resolvedConfig.svg,
      dryRun: true,
    })
    return {
      targetDir: resolvedDir,
      dryRun: true,
      templateVersion,
      config: { ...resolvedConfig, svg: `<svg:${resolvedConfig.svg.length}B>` },
      updatedFiles,
      iconFiles: iconPreview.files,
      residualTemplateHits,
    }
  }

  for (const { fullPath, content } of plannedWrites.values()) {
    await fs.writeFile(fullPath, content, 'utf8')
  }

  const iconResult = await syncV5AppIcons({
    appDir: resolvedDir,
    svgText: resolvedConfig.svg,
    dryRun: false,
    ...(rasterize ? { rasterize } : {}),
  })

  const versionCheck = await checkV5AppVersion({ appDir: resolvedDir })

  return {
    targetDir: resolvedDir,
    dryRun: false,
    templateVersion,
    config: { ...resolvedConfig, svg: `<svg:${resolvedConfig.svg.length}B>` },
    updatedFiles,
    iconFiles: iconResult.written,
    versionCheck: {
      version: versionCheck.currentVersion,
      cargoPackageName: versionCheck.cargoPackageName,
    },
    residualTemplateHits,
  }
}
