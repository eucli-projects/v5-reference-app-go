#!/usr/bin/env node
// 完整静默实机档启动器：把源应用目录复制到隔离临时目录，通过 CLI 参数静默拉起桌面客户端。
//
// 纯 Node ESM、零第三方依赖；支持 CLI 参数与环境变量（优先级 CLI > Env），绝不改写源应用目录。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { V5_APP_MANIFEST_FILE, parseReservedNameExemptions } from './lib/v5-app-package-manifest.mjs'

const RUNTIME_TOP_LEVEL_ENTRIES = Object.freeze([
  'data',
  'webview2',
  'window-bounds.json',
  'single-instance.json',
  'launch.local.json',
])

function readManifestExemptedTopLevelNames(sourceAppDir) {
  const manifestPath = path.join(sourceAppDir, V5_APP_MANIFEST_FILE)
  if (!fs.existsSync(manifestPath)) return new Set()
  let manifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`读取源应用目录 ${V5_APP_MANIFEST_FILE} 失败（${manifestPath}）：${error.message}`)
  }
  const exemptions = parseReservedNameExemptions(
    manifest?.reservedNameExemptions,
    `${V5_APP_MANIFEST_FILE}.reservedNameExemptions`,
  )
  return new Set(exemptions.map((item) => item.name.toLowerCase()))
}

export function copySilentAppDir(sourceAppDir, runDir) {
  const sourceRoot = path.resolve(sourceAppDir)
  const exemptedNames = readManifestExemptedTopLevelNames(sourceRoot)
  const skipSet = new Set(
    RUNTIME_TOP_LEVEL_ENTRIES.filter((entry) => !exemptedNames.has(entry)),
  )

  fs.mkdirSync(runDir, { recursive: true })
  fs.cpSync(sourceRoot, runDir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(sourceRoot, src)
      if (!rel || rel === '.') return true
      const top = rel.split(path.sep)[0].toLowerCase()
      return !skipSet.has(top)
    },
  })
}

function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    const readVal = (flag) => {
      if (i + 1 >= argv.length) throw new Error(`参数 ${flag} 缺少取值`)
      i += 1
      return argv[i]
    }
    if (token === '--app-dir') out.appDir = readVal('--app-dir')
    else if (token.startsWith('--app-dir=')) out.appDir = token.slice('--app-dir='.length)
    else if (token === '--temp-dir') out.tempDir = readVal('--temp-dir')
    else if (token.startsWith('--temp-dir=')) out.tempDir = token.slice('--temp-dir='.length)
    else if (token === '--data-dir') out.dataDir = readVal('--data-dir')
    else if (token.startsWith('--data-dir=')) out.dataDir = token.slice('--data-dir='.length)
    else if (token === '--instance') out.instance = readVal('--instance')
    else if (token.startsWith('--instance=')) out.instance = token.slice('--instance='.length)
    else if (token === '--cdp-port') out.cdpPort = readVal('--cdp-port')
    else if (token.startsWith('--cdp-port=')) out.cdpPort = token.slice('--cdp-port='.length)
    else throw new Error(`未知参数：${token}`)
  }
  return out
}

function readRequired(cliVal, envName) {
  const value = cliVal !== undefined ? String(cliVal).trim() : String(process.env[envName] ?? '').trim()
  if (!value) throw new Error(`缺少必需配置（CLI 或环境变量 ${envName}）`)
  return value
}

function readPort(cliVal, envName) {
  const raw = readRequired(cliVal, envName)
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`端口配置不合法（${envName}）：${raw}`)
  }
  return port
}

function log(message) {
  process.stderr.write(`[launch-desktop-silent] ${message}\n`)
}

function killProcessTree(target) {
  if (!target || target.exitCode !== null || target.signalCode !== null) return
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(target.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    })
    return
  }
  try {
    target.kill('SIGTERM')
  } catch {
    // 子进程已退出时无需处理。
  }
}

function main() {
  const cli = parseCliArgs(process.argv.slice(2))
  const sourceAppDir = path.resolve(readRequired(cli.appDir, 'V5_REFERENCE_APP_GO_SILENT_APP_DIR'))
  const tempDir = path.resolve(readRequired(cli.tempDir, 'V5_REFERENCE_APP_GO_SILENT_TEMP_DIR'))
  const cdpPort = readPort(cli.cdpPort, 'V5_REFERENCE_APP_GO_SILENT_CDP_PORT')
  const instance = readRequired(cli.instance, 'V5_REFERENCE_APP_GO_SILENT_INSTANCE')
  const dataDir = path.resolve(readRequired(cli.dataDir, 'V5_REFERENCE_APP_GO_SILENT_DATA_DIR'))

  const sourceExe = path.join(sourceAppDir, 'v5-reference-app-go.exe')
  if (!fs.existsSync(sourceExe) || !fs.statSync(sourceExe).isFile()) {
    throw new Error(`源应用目录缺少 v5-reference-app-go.exe：${sourceAppDir}`)
  }

  const runDir = path.join(tempDir, 'app')
  const targetExe = path.join(runDir, 'v5-reference-app-go.exe')
  const poisonWebviewDir = path.join(tempDir, 'poison-webview2-env')

  fs.rmSync(runDir, { recursive: true, force: true })
  fs.rmSync(poisonWebviewDir, { recursive: true, force: true })
  copySilentAppDir(sourceAppDir, runDir)

  log(`源应用目录：${sourceAppDir}`)
  log(`隔离应用目录：${runDir}`)
  log(`隔离数据目录：${dataDir}`)
  log(`毒化 WEBVIEW2_USER_DATA_FOLDER：${poisonWebviewDir}`)
  log(`CDP 端口：${cdpPort}`)

  let child = null
  let shuttingDown = false

  function shutdown(exitCode) {
    if (shuttingDown) return
    shuttingDown = true
    killProcessTree(child)
    process.exit(exitCode)
  }

  process.on('SIGINT', () => {
    log('收到 SIGINT，回收桌面进程树')
    shutdown(0)
  })
  process.on('SIGTERM', () => {
    log('收到 SIGTERM，回收桌面进程树')
    shutdown(0)
  })

  child = spawn(
    targetExe,
    [
      '--instance',
      instance,
      '--data-dir',
      dataDir,
      '--cdp-port',
      String(cdpPort),
      '--fw-launched',
      '--fw-action',
      'hide',
    ],
    {
      cwd: runDir,
      env: {
        ...process.env,
        WEBVIEW2_USER_DATA_FOLDER: poisonWebviewDir,
      },
      stdio: 'inherit',
      windowsHide: true,
    },
  )

  child.on('error', (error) => {
    log(`桌面客户端启动失败：${error.message}`)
    shutdown(1)
  })
  child.on('exit', (code, signal) => {
    if (shuttingDown) return
    log(`桌面客户端已退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`)
    shutdown(code && code > 0 ? code : 1)
  })
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false
  const current = path.resolve(fileURLToPath(import.meta.url))
  const entry = path.resolve(process.argv[1])
  return process.platform === 'win32'
    ? current.toLowerCase() === entry.toLowerCase()
    : current === entry
})()

if (isDirectRun) {
  main()
}
