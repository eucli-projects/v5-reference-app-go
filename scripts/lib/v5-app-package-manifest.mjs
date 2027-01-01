import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const rootDir = path.resolve(__dirname, '..', '..')
export const V5_APP_MANIFEST_FILE = 'fw-app.json'
export const V5_APP_MANIFEST_PATH = path.join(rootDir, V5_APP_MANIFEST_FILE)
export const V5_APP_BUILD_CONFIG_FILE = 'fw-app.build.json'
export const DEFAULT_V5_APP_PROFILE = 'release'
export const V5_APP_PROFILE_IDS = ['release', 'dev']

// 扁平便携包顶层保留目录名（大小写不敏感匹配）：
// data 与 webview2 为运行态用户目录，package 为历史布局保留名；默认禁止打包写入，
// 仅在 fw-app.json 通过通用字段 reservedNameExemptions 显式声明时放行。
export const RESERVED_PACKAGE_ENTRY_NAMES = Object.freeze(['data', 'webview2', 'package'])
export const RESERVED_EXEMPTION_NAME_MAX_LENGTH = 64
export const RESERVED_EXEMPTION_REASON_MAX_LENGTH = 240
const RESERVED_PACKAGE_ENTRY_SET = new Set(RESERVED_PACKAGE_ENTRY_NAMES)

export function isSafeId(id) {
  return /^[A-Za-z0-9_-]+$/.test(String(id || '').trim())
}

export function isV5AppProfile(profile) {
  return V5_APP_PROFILE_IDS.includes(String(profile || '').trim())
}

export function parseSemverStrict(raw) {
  const s = String(raw || '').trim()
  return /^\d+\.\d+\.\d+$/.test(s) ? s : ''
}

export function normalizeRel(raw, field) {
  const rel = String(raw || '').trim().replaceAll('\\', '/')
  if (!rel) throw new Error(`${field} 不能为空`)
  if (path.isAbsolute(rel)) throw new Error(`${field} 不允许是绝对路径: ${rel}`)
  const parts = rel.split('/')
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error(`${field} 不安全: ${rel}`)
  return rel
}

export function isReservedPackageEntryName(name) {
  const normalized = String(name || '').trim().toLowerCase()
  return normalized !== '' && RESERVED_PACKAGE_ENTRY_SET.has(normalized)
}

export function isReservedNameExempted(exemptions, name) {
  const target = String(name || '').trim().toLowerCase()
  if (!target || !Array.isArray(exemptions)) return false
  return exemptions.some(item => String(item?.name || '').trim().toLowerCase() === target)
}

export function parseReservedNameExemptions(value, field = 'reservedNameExemptions') {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error(`${field} 必须是数组`)

  const seen = new Set()
  return value.map((item, index) => {
    const where = `${field}[${index}]`
    const entry = assertPlainObject(item, where)
    assertKnownKeys(entry, where, ['name', 'reason'])

    const name = requiredStrictString(entry.name, `${where}.name`, RESERVED_EXEMPTION_NAME_MAX_LENGTH)
    const reason = requiredStrictString(entry.reason, `${where}.reason`, RESERVED_EXEMPTION_REASON_MAX_LENGTH)
    if (name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      throw new Error(`${where}.name 必须是单个目录名: ${name}`)
    }

    const dedupeKey = name.toLowerCase()
    if (seen.has(dedupeKey)) throw new Error(`${where}.name 重复: ${name}`)
    seen.add(dedupeKey)
    return { name, reason }
  })
}

export function assertNotReservedPackagePath(rel, field, reservedNameExemptions = []) {
  const first = String(rel || '').split('/')[0]
  const lower = first.toLowerCase()
  if (RESERVED_PACKAGE_ENTRY_SET.has(lower) && !isReservedNameExempted(reservedNameExemptions, lower)) {
    throw new Error(
      `${field} 不允许写入保留目录 ${lower}（若确需打包该目录，请在 fw-app.json 的 reservedNameExemptions 中显式声明）: ${rel}`,
    )
  }
}

function normalizeStageDir(raw, field) {
  const rel = normalizeRel(raw, field)
  const last = rel.split('/').at(-1)
  if (isReservedPackageEntryName(last)) {
    throw new Error(`${field} 不能以保留目录 ${last} 结尾`)
  }
  return rel
}

export async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'))
}

function assertPlainObject(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} 必须是对象`)
  return value
}

function assertKnownKeys(value, field, allowed) {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) throw new Error(`${field}.${key} 不是受支持字段`)
  }
}

function requiredString(value, field, maxLength = 240) {
  const out = String(value || '').trim()
  if (!out) throw new Error(`${field} 不能为空`)
  if (out.length > maxLength) throw new Error(`${field} 长度不能超过 ${maxLength}`)
  return out
}

function requiredStrictString(value, field, maxLength = 240) {
  if (value === undefined || value === null) throw new Error(`${field} 不能为空`)
  if (typeof value !== 'string') throw new Error(`${field} 必须是字符串`)
  const out = value.trim()
  if (!out) throw new Error(`${field} 不能为空`)
  if (out.length > maxLength) throw new Error(`${field} 长度不能超过 ${maxLength}`)
  return out
}

function validateBuildCommand(value, field) {
  const build = assertPlainObject(value, field)
  assertKnownKeys(build, field, ['command', 'args'])
  const command = requiredString(build.command, `${field}.command`, 80)
  if (!/^[A-Za-z0-9_.-]+$/.test(command)) throw new Error(`${field}.command 只能是命令名，不能包含路径或 shell 片段`)
  if (!Array.isArray(build.args)) throw new Error(`${field}.args 必须是数组`)
  return {
    command,
    args: build.args.map((arg, index) => requiredString(arg, `${field}.args[${index}]`, 240)),
  }
}

function validateCommands(value, field) {
  if (!Array.isArray(value)) throw new Error(`${field} 必须是数组`)
  const seen = new Set()
  return value.map((command, index) => {
    const item = assertPlainObject(command, `${field}[${index}]`)
    assertKnownKeys(item, `${field}[${index}]`, ['id', 'title'])
    const id = requiredString(item.id, `${field}[${index}].id`, 80)
    const title = requiredString(item.title, `${field}[${index}].title`, 80)
    if (!isSafeId(id)) throw new Error(`${field}[${index}].id 不合法: ${id}`)
    if (seen.has(id)) throw new Error(`${field}[${index}].id 重复: ${id}`)
    seen.add(id)
    return { id, title }
  })
}

function validatePackageFiles(value, field, reservedNameExemptions) {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${field} 必须是非空数组`)
  const seenTo = new Set()
  return value.map((entry, index) => {
    const item = assertPlainObject(entry, `${field}[${index}]`)
    assertKnownKeys(item, `${field}[${index}]`, ['from', 'to'])
    const from = normalizeRel(requiredString(item.from, `${field}[${index}].from`, 300), `${field}[${index}].from`)
    const to = normalizeRel(requiredString(item.to, `${field}[${index}].to`, 300), `${field}[${index}].to`)
    if (to.toLowerCase() === V5_APP_MANIFEST_FILE) {
      throw new Error(`${field}[${index}].to 不能覆盖 ${V5_APP_MANIFEST_FILE}`)
    }
    assertNotReservedPackagePath(to, `${field}[${index}].to`, reservedNameExemptions)
    const dedupeKey = to.toLowerCase()
    if (seenTo.has(dedupeKey)) throw new Error(`${field}[${index}].to 重复: ${to}`)
    seenTo.add(dedupeKey)
    return { from, to }
  })
}

function validatePackageProfile(value, field, reservedNameExemptions) {
  const profile = assertPlainObject(value, field)
  assertKnownKeys(profile, field, ['build', 'stageDir', 'files'])
  return {
    buildCommand: validateBuildCommand(profile.build, `${field}.build`),
    stageDir: normalizeStageDir(requiredString(profile.stageDir, `${field}.stageDir`, 240), `${field}.stageDir`),
    files: validatePackageFiles(profile.files, `${field}.files`, reservedNameExemptions),
  }
}

function validatePackageProfiles(value, field, reservedNameExemptions) {
  const profiles = assertPlainObject(value, field)
  assertKnownKeys(profiles, field, V5_APP_PROFILE_IDS)
  const out = {}
  for (const profileId of V5_APP_PROFILE_IDS) {
    if (!(profileId in profiles)) throw new Error(`${field}.${profileId} 缺失`)
    out[profileId] = validatePackageProfile(profiles[profileId], `${field}.${profileId}`, reservedNameExemptions)
  }
  return out
}

function validateProfileExecutableMappings(profiles, executable) {
  for (const [profileId, profile] of Object.entries(profiles)) {
    const hasExecutable = profile.files.some(file => file.to === executable)
    if (!hasExecutable) throw new Error(`profiles.${profileId}.files 必须包含 package.windowsExecutable 的来源映射: ${executable}`)
  }
}

export function normalizeV5AppManifest(raw, { appDir, expectedId, manifestPath }) {
  const manifest = assertPlainObject(raw, manifestPath)
  assertKnownKeys(manifest, manifestPath, [
    'type',
    'id',
    'name',
    'description',
    'versionSource',
    'package',
    'commands',
    'reservedNameExemptions',
  ])

  const type = requiredString(manifest.type, 'type', 24)
  if (type !== 'desktop-app') {
    throw new Error(`${manifestPath}.type 必须为 desktop-app，本地打包链路不支持: ${type}`)
  }

  const id = requiredString(manifest.id, 'id', 80)
  if (!isSafeId(id)) throw new Error(`app id 不合法: ${id}`)
  if (id !== expectedId) throw new Error(`发布声明 id 与预期不一致: manifest=${id}, expected=${expectedId}`)

  const reservedNameExemptions = parseReservedNameExemptions(
    manifest.reservedNameExemptions,
    'reservedNameExemptions',
  )

  const pkg = assertPlainObject(manifest.package, 'package')
  assertKnownKeys(pkg, 'package', ['windowsExecutable', 'icon'])
  const executable = normalizeRel(requiredString(pkg.windowsExecutable, 'package.windowsExecutable', 240), 'package.windowsExecutable')
  assertNotReservedPackagePath(executable, 'package.windowsExecutable', reservedNameExemptions)
  if (!executable.toLowerCase().endsWith('.exe')) throw new Error('package.windowsExecutable 必须指向 .exe')

  const icon = normalizeRel(requiredString(pkg.icon, 'package.icon', 240), 'package.icon')
  assertNotReservedPackagePath(icon, 'package.icon', reservedNameExemptions)

  return {
    appDir,
    manifestPath,
    type,
    id,
    name: requiredString(manifest.name, 'name', 120),
    description: requiredString(manifest.description, 'description', 500),
    versionSource: normalizeRel(requiredString(manifest.versionSource, 'versionSource', 240), 'versionSource'),
    executable,
    icon,
    commands: validateCommands(manifest.commands, 'commands'),
    reservedNameExemptions,
  }
}

export function normalizeV5AppBuildConfig(raw, { buildPath, reservedNameExemptions = [] }) {
  const config = assertPlainObject(raw, buildPath)
  assertKnownKeys(config, buildPath, ['profiles'])
  const exemptions = parseReservedNameExemptions(reservedNameExemptions, 'reservedNameExemptions')
  return { buildPath, profiles: validatePackageProfiles(config.profiles, 'profiles', exemptions) }
}

async function readRequiredJson(filePath, label) {
  try {
    return await readJson(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`缺少${label}: ${filePath}`)
    throw error
  }
}

export async function loadAppConfig() {
  const appDir = rootDir
  const manifestPath = V5_APP_MANIFEST_PATH
  const buildPath = path.join(appDir, V5_APP_BUILD_CONFIG_FILE)
  const manifest = await readRequiredJson(manifestPath, 'v5 app 应用清单')
  const buildConfig = await readRequiredJson(buildPath, 'v5 app 构建配置')
  const normalizedManifest = normalizeV5AppManifest(manifest, { appDir, expectedId: manifest.id, manifestPath })
  const normalizedBuild = normalizeV5AppBuildConfig(buildConfig, {
    buildPath,
    reservedNameExemptions: normalizedManifest.reservedNameExemptions,
  })
  validateProfileExecutableMappings(normalizedBuild.profiles, normalizedManifest.executable)
  return { ...normalizedManifest, ...normalizedBuild }
}
