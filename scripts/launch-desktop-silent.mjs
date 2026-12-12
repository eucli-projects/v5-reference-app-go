#!/usr/bin/env node
// 完整静默实机档启动器：把源应用目录复制到租约临时目录，注入隔离启动配置后静默拉起桌面客户端。
//
// 纯 Node ESM、零第三方依赖；绝不改写源应用目录。进程树由 eucli-inst 托管，本脚本额外监听
// 信号与子进程退出，Windows 下用 taskkill /T /F 回收桌面与 WebView2 进程树。
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

function readEnv(name) {
  const value = String(process.env[name] ?? '').trim()
  if (!value) throw new Error(`缺少环境变量 ${name}`)
  return value
}

function readPort(name) {
  const raw = readEnv(name)
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`环境变量 ${name} 不是合法端口：${raw}`)
  }
  return port
}

function log(message) {
  process.stderr.write(`[launch-desktop-silent] ${message}\n`)
}

const sourceAppDir = path.resolve(readEnv('V5_REFERENCE_APP_GO_SILENT_APP_DIR'))
const tempDir = path.resolve(readEnv('V5_REFERENCE_APP_GO_SILENT_TEMP_DIR'))
const cdpPort = readPort('V5_REFERENCE_APP_GO_SILENT_CDP_PORT')
const instance = readEnv('V5_REFERENCE_APP_GO_SILENT_INSTANCE')
const dataDir = path.resolve(readEnv('V5_REFERENCE_APP_GO_SILENT_DATA_DIR'))

const sourceExe = path.join(sourceAppDir, 'v5-reference-app-go.exe')
if (!fs.existsSync(sourceExe) || !fs.statSync(sourceExe).isFile()) {
  throw new Error(`源应用目录缺少 v5-reference-app-go.exe：${sourceAppDir}`)
}

const runDir = path.join(tempDir, 'app')
const targetExe = path.join(runDir, 'v5-reference-app-go.exe')
const poisonWebviewDir = path.join(tempDir, 'poison-webview2-env')

fs.rmSync(runDir, { recursive: true, force: true })
fs.rmSync(poisonWebviewDir, { recursive: true, force: true })
fs.mkdirSync(runDir, { recursive: true })
fs.cpSync(sourceAppDir, runDir, { recursive: true })

const launchConfigPath = path.join(runDir, 'launch.local.json')
fs.writeFileSync(
  launchConfigPath,
  `${JSON.stringify({ instance, dataDir }, null, 2)}\n`,
  'utf8',
)

log(`源应用目录：${sourceAppDir}`)
log(`隔离应用目录：${runDir}`)
log(`隔离数据目录：${dataDir}`)
log(`毒化 WEBVIEW2_USER_DATA_FOLDER：${poisonWebviewDir}`)
log(`CDP 端口：${cdpPort}`)

let child = null
let shuttingDown = false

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

child = spawn(targetExe, ['--fw-launched', '--fw-action', 'hide'], {
  cwd: runDir,
  env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: poisonWebviewDir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
  },
  stdio: 'inherit',
  windowsHide: true,
})

child.on('error', (error) => {
  log(`桌面客户端启动失败：${error.message}`)
  shutdown(1)
})
child.on('exit', (code, signal) => {
  if (shuttingDown) return
  log(`桌面客户端已退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`)
  shutdown(code && code > 0 ? code : 1)
})
