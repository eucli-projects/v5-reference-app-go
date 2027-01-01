import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import fssync from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { spawn } from 'node:child_process'
import {
  DEFAULT_V5_APP_PROFILE,
  V5_APP_MANIFEST_FILE,
  assertNotReservedPackagePath,
  isReservedNameExempted,
  isReservedPackageEntryName,
  isSafeId,
  isV5AppProfile,
  loadAppConfig,
  normalizeRel,
  parseReservedNameExemptions,
  parseSemverStrict,
  readJson,
  rootDir,
} from './v5-app-package-manifest.mjs'
import { isolatedV5AppTauriBuildEnv } from './tauri-build-env-policy.mjs'
import { validateV5AppWindowsExecutableMetadata } from './v5-app-artifact-validation.mjs'
import { packZipDirectory } from './v5-app-zip.mjs'
import {
  STAGE_OVERRIDE_PROFILE,
  applyCargoTargetEnv,
  resolveBuildInputPath,
  resolveBuildLocations,
} from './build-locations.mjs'

export { DEFAULT_V5_APP_PROFILE, isSafeId, loadAppConfig, normalizeRel, parseSemverStrict, readJson, rootDir }

const V5_APP_ICON_MIME_BY_EXT = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
])

export async function exists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

function uniqueTempSuffix() {
  return `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
}

function cmdQuote(value) {
  const raw = String(value)
  if (!raw) return '""'
  if (!/[\s"^&|<>%]/.test(raw)) return raw
  return `"${raw.replaceAll('%', '%%').replace(/["^]/g, match => `^${match}`)}"`
}

function resolveSpawnSpec(command, args) {
  if (process.platform === 'win32' && command === 'pnpm') {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', ['pnpm.cmd', ...args].map(cmdQuote).join(' ')],
    }
  }
  return { command, args }
}

// 构建子进程的 stdout 汇入父进程 stderr：命令行工具自身的 stdout 只留给协议回执解析的 JSON。
export function run(command, args, cwd, opts = {}) {
  return new Promise((resolve, reject) => {
    const spec = resolveSpawnSpec(command, args)
    const child = spawn(spec.command, spec.args, {
      cwd,
      stdio: ['inherit', process.stderr, 'inherit'],
      shell: false,
      ...opts,
    })
    child.on('error', reject)
    child.on('exit', code => {
      if ((code ?? 0) === 0) resolve()
      else reject(new Error(`${command} ${args.join(' ')} failed with exit ${code}`))
    })
  })
}

function v5AppBuildRunOptions(opts = {}) {
  return { env: isolatedV5AppTauriBuildEnv(applyCargoTargetEnv({ ...process.env, ...opts.env })) }
}

async function validateV5AppArtifact(config, profileId, executablePath, opts = {}) {
  if (opts.validateArtifacts === false) return
  await validateV5AppWindowsExecutableMetadata(config, profileId, executablePath)
}

export async function sha256FileHex(filePath) {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fssync.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function copyEntry(src, dst) {
  const st = await fs.stat(src).catch(error => {
    throw new Error(`缺少打包输入: ${src} (${error.message})`)
  })
  if (st.isDirectory()) {
    await fs.rm(dst, { recursive: true, force: true })
    await fs.mkdir(path.dirname(dst), { recursive: true })
    await fs.cp(src, dst, { recursive: true })
    return
  }
  if (!st.isFile()) throw new Error(`打包输入不是文件或目录: ${src}`)
  await fs.mkdir(path.dirname(dst), { recursive: true })
  await fs.copyFile(src, dst)
}

async function statOrNull(filePath) {
  try {
    return await fs.lstat(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function rollbackOverlay(dstDir, backupDir, steps, createdDst) {
  const failures = []
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index]
    if (step.kind === 'placed') {
      await fs.rm(path.join(dstDir, step.rel), { force: true }).catch(error => {
        failures.push(`移除新文件失败 ${step.rel}: ${error.message}`)
      })
    } else if (step.kind === 'backedUp') {
      const backupPath = path.join(backupDir, step.rel)
      const targetPath = path.join(dstDir, step.rel)
      if (await exists(backupPath)) {
        await fs.rename(backupPath, targetPath).catch(error => {
          failures.push(`恢复旧文件失败 ${step.rel}: ${error.message}`)
        })
      }
    } else if (step.kind === 'createdDir') {
      // 若目录内已有非本次创建的内容，rmdir 会失败并安全跳过。
      await fs.rmdir(path.join(dstDir, step.rel)).catch(() => {})
    }
  }
  if (createdDst) {
    await fs.rmdir(dstDir).catch(() => {})
  }
  return failures
}

// 事务性逐文件覆盖合并：只覆写本次包内声明的文件，dstDir 中已有的用户数据目录
// （如 data/、webview2/、window-bounds.json、launch.local.json 等）原样保留。
async function overlayDirFromTmp(srcDir, dstDir) {
  const parent = path.dirname(dstDir)
  const base = path.basename(dstDir)
  const backupDir = path.join(parent, `.tmp-backup-${base}-${uniqueTempSuffix()}`)
  const steps = []
  let createdDst = false

  const existingDst = await statOrNull(dstDir)
  if (existingDst && !existingDst.isDirectory()) {
    throw new Error(`v5 app staging 路径已存在但不是目录，拒绝覆盖: ${dstDir}`)
  }
  if (!existingDst) {
    await fs.mkdir(dstDir, { recursive: true })
    createdDst = true
  }

  const mergeDir = async (currentSrc, relPrefix) => {
    const entries = await fs.readdir(currentSrc, { withFileTypes: true })
    for (const entry of entries) {
      const rel = relPrefix ? path.join(relPrefix, entry.name) : entry.name
      const srcPath = path.join(currentSrc, entry.name)
      const dstPath = path.join(dstDir, rel)

      if (entry.isDirectory()) {
        const targetStat = await statOrNull(dstPath)
        if (targetStat && !targetStat.isDirectory()) {
          throw new Error(`目标路径已存在同名文件，拒绝覆盖目录: ${dstPath}`)
        }
        if (!targetStat) {
          await fs.mkdir(dstPath)
          steps.push({ kind: 'createdDir', rel })
        }
        await mergeDir(srcPath, rel)
        continue
      }

      if (!entry.isFile()) {
        throw new Error(`不支持的打包条目类型，拒绝覆盖: ${srcPath}`)
      }

      const targetStat = await statOrNull(dstPath)
      if (targetStat?.isDirectory()) {
        throw new Error(`目标路径已存在同名目录，拒绝覆盖文件: ${dstPath}`)
      }
      if (targetStat) {
        const backupPath = path.join(backupDir, rel)
        await fs.mkdir(path.dirname(backupPath), { recursive: true })
        try {
          await fs.rename(dstPath, backupPath)
        } catch (error) {
          throw new Error(`无法备份并覆盖 staging 文件，可能应用仍在运行: ${dstPath} (${error.message})`)
        }
        steps.push({ kind: 'backedUp', rel })
      }

      try {
        await fs.rename(srcPath, dstPath)
      } catch (error) {
        throw new Error(`写入 staging 文件失败，可能应用仍在运行: ${dstPath} (${error.message})`)
      }
      steps.push({ kind: 'placed', rel })
    }
  }

  try {
    await mergeDir(srcDir, '')
  } catch (error) {
    const rollbackErrors = await rollbackOverlay(dstDir, backupDir, steps, createdDst)
    await fs.rm(backupDir, { recursive: true, force: true }).catch(() => {})
    const rollbackSuffix = rollbackErrors.length ? `；回滚异常: ${rollbackErrors.join('; ')}` : ''
    throw new Error(`${error.message}${rollbackSuffix}`)
  }

  await fs.rm(backupDir, { recursive: true, force: true })
}

async function assertNoUnexemptedReservedEntries(packageRoot, reservedNameExemptions) {
  const exemptions = parseReservedNameExemptions(reservedNameExemptions, 'reservedNameExemptions')
  const entries = await fs.readdir(packageRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (isReservedPackageEntryName(entry.name) && !isReservedNameExempted(exemptions, entry.name)) {
      throw new Error(
        `程序包根目录不允许包含未豁免的保留目录/条目: ${entry.name}（若确需打包请在 fw-app.json 的 reservedNameExemptions 中声明）`,
      )
    }
  }
}

function getV5AppIconMime(iconRel) {
  return V5_APP_ICON_MIME_BY_EXT.get(path.extname(String(iconRel || '')).toLowerCase()) || ''
}

async function zipDirContents(sourceDir, zipPath) {
  await fs.rm(zipPath, { force: true })
  await fs.mkdir(path.dirname(zipPath), { recursive: true })
  packZipDirectory(sourceDir, zipPath)
}

export async function loadV5AppVersion(config) {
  const source = normalizeRel(config.versionSource, 'versionSource')
  const data = await readJson(path.join(config.appDir, source))
  const version = parseSemverStrict(data.version)
  if (!version) throw new Error(`${source}.version 必须是 x.y.z 格式`)
  return version
}

export function normalizeV5AppProfile(profile = DEFAULT_V5_APP_PROFILE) {
  const id = String(profile || DEFAULT_V5_APP_PROFILE).trim()
  if (!isV5AppProfile(id)) throw new Error(`v5 app profile 不受支持: ${id || '(empty)'}`)
  return id
}

export function getV5AppProfile(config, profile = DEFAULT_V5_APP_PROFILE) {
  const id = normalizeV5AppProfile(profile)
  const profileConfig = config.profiles?.[id]
  if (!profileConfig) throw new Error(`v5 app profile 缺失: ${id}`)
  return { id, ...profileConfig }
}

// 发版暂存目录：开发配置只覆盖 release profile，dev profile 仍用 fw-app.build.json 里写的出口。
export function defaultV5AppStageDir(config, profile = DEFAULT_V5_APP_PROFILE) {
  const id = normalizeV5AppProfile(profile)
  const override = id === STAGE_OVERRIDE_PROFILE ? resolveBuildLocations().packageStageDir : ''
  return override || path.join(config.appDir, getV5AppProfile(config, id).stageDir)
}

// 装配清单里的来源路径按默认 Rust 编译目录书写，这里统一映射到开发配置指定的实际目录。
// 传进来的 fromRel 必须是已归一化的相对路径（normalizeRel 的产物）。
function resolveProfileInputPath(config, fromRel) {
  const { rustTargetDir } = resolveBuildLocations()
  return resolveBuildInputPath(config.appDir, fromRel, rustTargetDir)
}

function validateCommands(commands) {
  if (!Array.isArray(commands)) throw new Error('commands 必须是数组')
  const seen = new Set()
  return commands.map(command => {
    const id = String(command?.id || '').trim()
    const title = String(command?.title || '').trim()
    if (!isSafeId(id)) throw new Error(`command id 不合法: ${id}`)
    if (!title || title.length > 80) throw new Error(`command title 不合法: ${id}`)
    if (seen.has(id)) throw new Error(`command id 重复: ${id}`)
    seen.add(id)
    return { id, title }
  })
}

function buildRuntimeManifest(config, version) {
  const reservedNameExemptions = parseReservedNameExemptions(
    config.reservedNameExemptions,
    'reservedNameExemptions',
  )
  return {
    type: config.type,
    id: config.id,
    name: config.name,
    description: config.description,
    version,
    package: {
      windowsExecutable: normalizeRel(config.executable, 'executable'),
      icon: normalizeRel(config.icon, 'icon'),
    },
    commands: validateCommands(config.commands || []),
    ...(reservedNameExemptions.length > 0 ? { reservedNameExemptions } : {}),
  }
}

async function validateStagedV5AppLayout(rootPath, manifest) {
  if (manifest.type !== 'desktop-app') throw new Error(`fw-app.type 必须为 desktop-app: ${manifest.type}`)
  const executable = normalizeRel(manifest.package.windowsExecutable, 'fw-app.package.windowsExecutable')
  const icon = normalizeRel(manifest.package.icon, 'fw-app.package.icon')
  if (!(await exists(path.join(rootPath, executable)))) throw new Error(`windowsExecutable 不存在: ${executable}`)
  if (!(await exists(path.join(rootPath, icon)))) throw new Error(`icon 不存在: ${icon}`)
  if (!getV5AppIconMime(icon)) throw new Error(`fw-app.package.icon 必须是受支持的图片格式: ${icon}`)
  if (!(await exists(path.join(rootPath, V5_APP_MANIFEST_FILE)))) {
    throw new Error(`staging 目录缺少 ${V5_APP_MANIFEST_FILE}`)
  }
}

async function validatePackagedContents(packageRoot, manifest, reservedNameExemptions) {
  await validateStagedV5AppLayout(packageRoot, manifest)
  await assertNoUnexemptedReservedEntries(packageRoot, reservedNameExemptions)
}

async function writeRuntimeManifest(packageRoot, manifest) {
  await fs.writeFile(path.join(packageRoot, V5_APP_MANIFEST_FILE), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
}

async function populateCleanPackageDir(config, profile, packageRoot, version) {
  await fs.mkdir(packageRoot, { recursive: true })

  for (const file of profile.files) {
    const toRel = normalizeRel(file.to, 'files.to')
    await copyEntry(resolveProfileInputPath(config, normalizeRel(file.from, 'files.from')), path.join(packageRoot, toRel))
  }

  const manifest = buildRuntimeManifest(config, version)
  await writeRuntimeManifest(packageRoot, manifest)
  await validatePackagedContents(packageRoot, manifest, config.reservedNameExemptions)
  return manifest
}

async function assembleV5AppStage(config, opts = {}) {
  const profile = getV5AppProfile(config, opts.profile)
  if (!opts.noBuild) {
    await run(profile.buildCommand.command, profile.buildCommand.args, config.appDir, v5AppBuildRunOptions(opts))
  }

  const version = await loadV5AppVersion(config)
  const stageDir = path.resolve(config.appDir, String(opts.stageDir || defaultV5AppStageDir(config, profile.id)))
  const parent = path.dirname(stageDir)
  const base = path.basename(stageDir)
  const tmpDir = path.join(parent, `.tmp-stage-${base}-${uniqueTempSuffix()}`)
  const targetZipPath = opts.zipPath ? path.resolve(opts.zipPath) : ''
  const tmpZipPath = targetZipPath
    ? path.join(path.dirname(targetZipPath), `.tmp-${path.basename(targetZipPath)}-${uniqueTempSuffix()}`)
    : ''

  await fs.mkdir(parent, { recursive: true })
  await fs.rm(tmpDir, { recursive: true, force: true })
  await fs.mkdir(tmpDir, { recursive: true })

  try {
    const manifest = await populateCleanPackageDir(config, profile, tmpDir, version)
    const tmpExecutablePath = path.join(tmpDir, manifest.package.windowsExecutable)
    await validateV5AppArtifact(config, profile.id, tmpExecutablePath, opts)

    // 先从 100% 干净的 tmpDir 产出扁平 ZIP，确保绝不混入 stageDir 中已有的用户 data/ 与 webview2/。
    if (tmpZipPath) {
      await zipDirContents(tmpDir, tmpZipPath)
    }

    await overlayDirFromTmp(tmpDir, stageDir)

    if (tmpZipPath) {
      await fs.rm(targetZipPath, { force: true })
      await fs.rename(tmpZipPath, targetZipPath)
    }

    return {
      appId: config.id,
      profile: profile.id,
      version,
      stageDir,
      executablePath: path.join(stageDir, manifest.package.windowsExecutable),
      manifestPath: path.join(stageDir, V5_APP_MANIFEST_FILE),
      manifest,
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    if (tmpZipPath) {
      await fs.rm(tmpZipPath, { force: true }).catch(() => {})
    }
  }
}

export async function stageV5AppPackage(config, opts = {}) {
  return await assembleV5AppStage(config, opts)
}

function findExecutableFileMapping(config, profileConfig) {
  const executable = normalizeRel(config.executable, 'executable')
  const match = profileConfig.files.find(file => normalizeRel(file.to, 'files.to') === executable)
  if (!match) throw new Error(`profiles.${profileConfig.id}.files 必须包含 windowsExecutable 的来源映射: ${executable}`)
  return {
    from: normalizeRel(match.from, 'files.from'),
    to: executable,
  }
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b)
}

export async function syncV5AppExecutable(config, opts = {}) {
  const profile = getV5AppProfile(config, opts.profile)
  if (!opts.noBuild) {
    await run(profile.buildCommand.command, profile.buildCommand.args, config.appDir, v5AppBuildRunOptions(opts))
  }

  const version = await loadV5AppVersion(config)
  const stageDir = path.resolve(config.appDir, String(opts.stageDir || defaultV5AppStageDir(config, profile.id)))
  if (!(await exists(stageDir))) throw new Error(`v5 app staging 目录不存在，请先运行 build:app: ${stageDir}`)

  const expectedManifest = buildRuntimeManifest(config, version)
  const manifestPath = path.join(stageDir, V5_APP_MANIFEST_FILE)
  const currentManifest = await readJson(manifestPath).catch(error => {
    throw new Error(`读取 staging ${V5_APP_MANIFEST_FILE} 失败，请先运行 build:app: ${error.message}`)
  })
  if (!sameJson(currentManifest, expectedManifest)) {
    throw new Error(`staging ${V5_APP_MANIFEST_FILE} 与当前发布声明不一致，请先运行 build:app 完整刷新应用目录`)
  }

  const executable = findExecutableFileMapping(config, profile)
  const exemptions = parseReservedNameExemptions(config.reservedNameExemptions, 'reservedNameExemptions')
  assertNotReservedPackagePath(executable.to, 'executable', exemptions)
  const src = resolveProfileInputPath(config, normalizeRel(executable.from, 'files.from'))
  const dst = path.join(stageDir, executable.to)
  if (!(await exists(src))) throw new Error(`windowsExecutable 构建产物不存在: ${executable.from}`)

  const tmp = path.join(path.dirname(dst), `.tmp-${path.basename(dst)}-${uniqueTempSuffix()}`)
  await fs.copyFile(src, tmp)
  try {
    await fs.rename(tmp, dst)
  } catch (error) {
    await fs.rm(tmp, { force: true }).catch(() => {})
    throw new Error(`替换 staging 入口 exe 失败，可能应用仍在运行: ${dst} (${error.message})`)
  }

  await validateStagedV5AppLayout(stageDir, expectedManifest)
  await validateV5AppArtifact(config, profile.id, dst, opts)
  return {
    appId: config.id,
    profile: profile.id,
    version,
    stageDir,
    executablePath: dst,
    manifestPath,
  }
}

// 成品产出边界：装配扁平 release 包并输出纯净商店基础包，发布由上层的中央工具负责。
export async function buildV5AppPackage(config, opts) {
  const profile = normalizeV5AppProfile(opts?.profile)
  if (profile !== DEFAULT_V5_APP_PROFILE) throw new Error('v5 app 正式打包只允许 release profile')

  const version = await loadV5AppVersion(config)
  const outDir = String(opts?.outDir || resolveBuildLocations().packageOutDir)
  const zipName = `${config.id}-${version}-windows.zip`
  const zipPath = path.join(outDir, zipName)

  const staged = await assembleV5AppStage(config, {
    noBuild: opts?.noBuild,
    profile,
    stageDir: opts?.stageDir,
    validateArtifacts: opts?.validateArtifacts,
    env: opts?.env,
    zipPath,
  })

  const sha256 = await sha256FileHex(zipPath)
  const sizeBytes = (await fs.stat(zipPath)).size

  return {
    appId: config.id,
    version: staged.version,
    zipName,
    zipPath,
    sha256,
    sizeBytes,
    stageDir: staged.stageDir,
    manifest: staged.manifest,
  }
}
