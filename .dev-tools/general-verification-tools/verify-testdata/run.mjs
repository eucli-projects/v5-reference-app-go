#!/usr/bin/env node
// verify-testdata：v5-reference-app-go 测试数据生成器端到端验收原子。
//
// 场景 A（托管租约全链路验收）：
//   在 eucli-inst 命名租约内用 eucli-testdata 灌入 fresh-empty 预设，再以
//   --append --topics custom-inject 追加定向消息；通过 eucli-inst up 拉起真实
//   轻量托管实例（真实编译的 Go 侧车与 Vite 开发桥接），经真实 WebSocket RPC
//   核验 reference.health / reference.settings.get / reference.echo 的读取结果；
//   最后断言 down 的 protectReport.clean 与租约释放。
//
// 场景 B（冻结异常反证与安全回收）：
//   用真实编译的 Go 侧车实测 corrupt-settings、corrupt-migrations 与 future-version
//   在启动期显式失败且不静默覆盖原损坏字节；最后验证 eucli-testdata clean 的安全回收
//   与非生成器目录拒绝。
//
// 全程零源码工作区污染：侧车编译到系统临时目录，所有租约在 finally 中回收。

import nodeAssert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const TESTDATA_CLI = path.join(REPO_ROOT, '.dev-tools', 'eucli-testdata', 'cli.mjs')

const IS_WINDOWS = process.platform === 'win32'
const SIDECAR_EXE_NAME = 'v5-reference-app-go-backend.exe'
const DEV_ENDPOINT_ROUTE = '/__v5_reference_app_go_dev_endpoint'
const RPC_PREFIX = 'reference'
const E2E_MESSAGE = 'E2E injected settings message'

const BACKEND_BUILD_TIMEOUT_MS = 180_000
const INST_COMMAND_TIMEOUT_MS = 60_000
const INST_UP_TIMEOUT_MS = 180_000
const INST_DOWN_TIMEOUT_MS = 60_000
const SIDECAR_EXIT_TIMEOUT_MS = 30_000
const DEV_ENDPOINT_TIMEOUT_MS = 30_000
const DEV_ENDPOINT_REQUEST_TIMEOUT_MS = 5_000
const RPC_CONNECT_TIMEOUT_MS = 10_000
const RPC_REQUEST_TIMEOUT_MS = 10_000
const POLL_INTERVAL_MS = 250

function log(message) {
  process.stdout.write(`[verify-testdata] ${message}\n`)
}

function warn(message) {
  process.stderr.write(`[verify-testdata] ${message}\n`)
}

function errorText(error) {
  return String(error?.message || error || '未知错误')
}

function compactOutput(text, limit = 3000) {
  const value = String(text || '').trim()
  return value.length > limit ? `${value.slice(0, limit)}…（已截断）` : value
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

async function pollUntil(description, probe, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let lastObservation = null
  while (Date.now() <= deadline) {
    try {
      const value = await probe()
      if (value !== undefined) return value
      lastObservation = value
    } catch (error) {
      lastObservation = { error: errorText(error) }
    }
    await delay(POLL_INTERVAL_MS)
  }
  throw new Error(
    `等待「${description}」超时（${timeoutMs}ms）；最后一次观测：${compactOutput(JSON.stringify(lastObservation))}`,
  )
}

function normalizedPathForCompare(value) {
  const resolved = path.resolve(String(value || ''))
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    return resolved
  }
}

function samePath(left, right) {
  const leftPath = normalizedPathForCompare(left)
  const rightPath = normalizedPathForCompare(right)
  return IS_WINDOWS ? leftPath.toLowerCase() === rightPath.toLowerCase() : leftPath === rightPath
}

function runProcess(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeoutMs ?? INST_COMMAND_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
    env: options.env ?? process.env,
  })
  if (result.error) throw new Error(`无法执行 ${command}：${errorText(result.error)}`)
  return result
}

export function parseJsonOutput(stdout, label = '命令输出') {
  const text = String(stdout ?? '').trim()
  assert(text !== '', `${label}为空，无法解析 JSON`)
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label}不是合法 JSON：${errorText(error)}\n原文：${compactOutput(text)}`)
  }
}

function parseOptionalJson(stdout) {
  const text = String(stdout ?? '').trim()
  if (text === '') return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function runTestdata(args, label) {
  const result = runProcess(process.execPath, [TESTDATA_CLI, ...args], { timeoutMs: 120_000 })
  if (result.status !== 0) {
    throw new Error(
      `${label}失败（退出码 ${result.status ?? 'null'}）：${compactOutput(result.stderr || result.stdout)}`,
    )
  }
  return parseJsonOutput(result.stdout, label)
}

function runInst(args, label, options = {}) {
  const result = runProcess('eucli-inst', args, { timeoutMs: options.timeoutMs ?? INST_COMMAND_TIMEOUT_MS })
  const payload = parseOptionalJson(result.stdout)
  if (result.status !== 0 && !options.allowFailure) {
    const detail = isPlainObject(payload?.error)
      ? `${payload.error.code || 'UNKNOWN'} ${payload.error.message || ''}`.trim()
      : compactOutput(result.stderr || result.stdout)
    throw new Error(`${label}失败（退出码 ${result.status ?? 'null'}）：${detail}`)
  }
  return {
    status: result.status,
    payload,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  }
}

function expectInstSuccess(args, label, options = {}) {
  const run = runInst(args, label, options)
  assert(run.payload?.ok === true, `${label}未返回 ok: true：${compactOutput(run.stdout || run.stderr)}`)
  return run.payload.data
}

function readJsonFile(filePath, label) {
  const text = fs.readFileSync(filePath, 'utf8')
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`${label}不是合法 JSON：${filePath}：${errorText(error)}`)
  }
}

export function assertHealthPayload(result, expectedDataVersion) {
  assert(isPlainObject(result), `${RPC_PREFIX}.health 结果不是对象`)
  assert(result.ok === true, `${RPC_PREFIX}.health ok 应为 true，实际 ${String(result.ok)}`)
  assert(
    result.dataVersion === expectedDataVersion,
    `${RPC_PREFIX}.health dataVersion 应为 ${expectedDataVersion}，实际 ${String(result.dataVersion)}`,
  )
  assert(
    typeof result.dataDir === 'string' && result.dataDir !== '',
    `${RPC_PREFIX}.health dataDir 必须是非空字符串`,
  )
  return { ok: true, dataVersion: result.dataVersion, dataDir: result.dataDir }
}

export function assertSettingsPayload(result, expectedSettings) {
  assert(isPlainObject(expectedSettings), '期望的 settings.json 不是对象')
  assert(isPlainObject(result), `${RPC_PREFIX}.settings.get 结果不是对象`)
  nodeAssert.deepEqual(result, expectedSettings)
  return {
    schemaVersion: result.schemaVersion,
    dataVersion: result.dataVersion,
    message: result.message,
  }
}

class SidecarRpcClient {
  constructor(ws, timeoutMs) {
    this.ws = ws
    this.timeoutMs = timeoutMs
    this.pending = new Map()
    this.nextId = 1
    this.closed = false
    ws.addEventListener('message', (event) => this.handleMessage(event))
    ws.addEventListener('close', () => this.handleClose())
  }

  static connect(url, token, timeoutMs = RPC_CONNECT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      const target = `${url}?token=${encodeURIComponent(token)}`
      const ws = new WebSocket(target)
      let settled = false
      let timer = null

      const onOpen = () => settle(null)
      const onError = () => settle(new Error(`无法连接侧车 WebSocket：${url}`))
      const settle = (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        ws.removeEventListener('open', onOpen)
        ws.removeEventListener('error', onError)
        if (error) {
          try {
            ws.close()
          } catch {}
          reject(error)
          return
        }
        resolve(new SidecarRpcClient(ws, RPC_REQUEST_TIMEOUT_MS))
      }

      timer = setTimeout(() => settle(new Error(`连接侧车 WebSocket 超时（${timeoutMs}ms）：${url}`)), timeoutMs)
      ws.addEventListener('open', onOpen)
      ws.addEventListener('error', onError)
    })
  }

  handleMessage(event) {
    const raw = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')
    let frame = null
    try {
      frame = JSON.parse(raw)
    } catch {
      return
    }
    if (!isPlainObject(frame) || frame.type !== 'response' || typeof frame.id !== 'string') return
    const entry = this.pending.get(frame.id)
    if (!entry) return
    this.pending.delete(frame.id)
    clearTimeout(entry.timer)
    entry.resolve(frame)
  }

  handleClose() {
    this.closed = true
    const error = new Error('侧车 WebSocket 已关闭')
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
      entry.reject(error)
    }
    this.pending.clear()
  }

  request(method, params = {}) {
    if (this.closed) return Promise.reject(new Error('侧车 WebSocket 已关闭'))
    const id = `verify-${this.nextId}`
    this.nextId += 1
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return
        reject(new Error(`RPC 超时（${this.timeoutMs}ms）：${method}`))
      }, this.timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.ws.send(JSON.stringify({ id, type: 'request', method, params }))
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(new Error(`发送 RPC 失败：${errorText(error)}`))
      }
    })
  }

  close() {
    if (this.closed) return
    this.closed = true
    try {
      this.ws.close()
    } catch {}
    this.handleClose()
  }
}

async function requestOk(rpc, method, params, label) {
  const frame = await rpc.request(method, params)
  if (frame.ok !== true) {
    const message = frame.error?.message || '(无错误信息)'
    throw new Error(`${label} 返回错误：${message}`)
  }
  return frame.result
}

const checks = []

function recordCheck(name, detail) {
  checks.push({ name, detail })
  log(`PASS ${name}：${JSON.stringify(detail)}`)
}

function acquireLease(leaseName, backendExe) {
  const data = expectInstSuccess(
    ['lease', 'acquire', '--repo', REPO_ROOT, '--name', leaseName, '--var', `backend_exe=${backendExe}`, '--json'],
    '租约申请',
  )
  assert(typeof data?.leaseId === 'string' && data.leaseId !== '', '租约申请结果缺少 leaseId')
  assert(typeof data?.dirs?.data === 'string' && data.dirs.data !== '', '租约申请结果缺少 dirs.data')
  assert(Number.isInteger(data?.ports?.web), '租约申请结果缺少 ports.web')
  return data
}

function releaseLease(leaseName) {
  const data = expectInstSuccess(['lease', 'release', leaseName, '--json'], '租约释放')
  assert(typeof data?.leaseId === 'string', '租约释放结果缺少 leaseId')
  return data
}

function startInstance(leaseName, backendExe) {
  const data = expectInstSuccess(
    ['up', '--repo', REPO_ROOT, '--name', leaseName, '--var', `backend_exe=${backendExe}`, '--json'],
    '实例启动',
    { timeoutMs: INST_UP_TIMEOUT_MS },
  )
  assert(data?.state === 'running', `实例启动后 state 应为 running，实际 ${String(data?.state)}`)
  const processes = Array.isArray(data.processes) ? data.processes : []
  const devWeb = processes.find((item) => item?.name === 'dev-web')
  assert(devWeb?.ready === true && devWeb?.running === true, 'dev-web 进程未就绪')
  return data
}

function stopInstance(leaseName) {
  const run = runInst(['down', leaseName, '--json'], '实例停止', {
    allowFailure: true,
    timeoutMs: INST_DOWN_TIMEOUT_MS,
  })
  const report = run.payload?.data?.protectReport
  assert(run.status === 0 && run.payload?.ok === true, `实例停止失败：${compactOutput(run.stderr || run.stdout)}`)
  assert(isPlainObject(report) && report.clean === true, `实例停止后 protectReport.clean 不为 true：${JSON.stringify(report)}`)
  return { clean: report.clean, gitChanged: report.git?.changed === true }
}

function assertLeaseAbsent(leaseName, leaseId) {
  const data = expectInstSuccess(['ls', '--json'], '租约列表查询')
  const leases = Array.isArray(data) ? data : []
  const stillActive = leases.some(
    (lease) => String(lease?.leaseId || '') === leaseId || String(lease?.name || '') === leaseName,
  )
  assert(!stillActive, `本次租约仍残留在活跃列表中：${leaseName}（${leaseId}）`)
  return { activeLeases: leases.length }
}

function generateManagedFixtures(dataDir) {
  const fresh = runTestdata(['generate', '--out', dataDir, '--preset', 'fresh-empty', '--json'], 'fresh-empty 生成')
  assert(fresh.ok === true && fresh.topics.includes('base'), 'fresh-empty 未生成 base 基底')

  const append = runTestdata(
    [
      'generate',
      '--out',
      dataDir,
      '--append',
      '--topics',
      'custom-inject',
      '--custom-json',
      JSON.stringify({ message: E2E_MESSAGE }),
      '--json',
    ],
    'custom-inject 追加批次生成',
  )
  assert(append.ok === true && append.reused === true, 'custom-inject 追加批次未复用已有基底')

  const expectedSettings = readJsonFile(path.join(dataDir, 'settings.json'), '生成的 settings.json')
  assert(expectedSettings.message === E2E_MESSAGE, `settings.json message 不匹配：${expectedSettings.message}`)
  return { dataVersion: fresh.dataVersion, expectedSettings }
}

async function waitForDevEndpoint(port, expectedDataDir) {
  const endpointUrl = `http://127.0.0.1:${port}${DEV_ENDPOINT_ROUTE}`
  return pollUntil(
    'dev-web 开发桥接端点',
    async () => {
      let response
      try {
        response = await fetch(endpointUrl, {
          cache: 'no-store',
          signal: AbortSignal.timeout(DEV_ENDPOINT_REQUEST_TIMEOUT_MS),
        })
      } catch {
        return undefined
      }
      if (response.status !== 200) throw new Error(`开发桥接端点状态码应为 200，实际 ${response.status}`)
      const payload = await response.json()
      const url = String(payload?.url || '').trim()
      const token = String(payload?.token || '').trim()
      const dataDir = String(payload?.dataDir || '').trim()
      assert(url.startsWith('ws://127.0.0.1:'), `url 非法：${url}`)
      assert(token !== '' && samePath(dataDir, expectedDataDir), 'token 或 dataDir 校验失败')
      return { url, token, dataDir }
    },
    DEV_ENDPOINT_TIMEOUT_MS,
  )
}

async function verifySidecarRpc(endpoint, fixture) {
  const rpc = await SidecarRpcClient.connect(endpoint.url, endpoint.token)
  try {
    const health = await requestOk(rpc, `${RPC_PREFIX}.health`, {}, `${RPC_PREFIX}.health`)
    recordCheck('health', assertHealthPayload(health, fixture.dataVersion))

    const settings = await requestOk(rpc, `${RPC_PREFIX}.settings.get`, {}, `${RPC_PREFIX}.settings.get`)
    recordCheck('settings.get', assertSettingsPayload(settings, fixture.expectedSettings))

    const echo = await requestOk(rpc, `${RPC_PREFIX}.echo`, { ok: true }, `${RPC_PREFIX}.echo`)
    nodeAssert.deepEqual(echo, { echo: { ok: true } })
    recordCheck('echo', echo)
  } finally {
    rpc.close()
  }
}

async function runManagedScenario(backendExe) {
  const leaseName = `verify-testdata-${process.pid}-${Date.now().toString(36)}`
  let lease = null
  let running = false
  try {
    lease = acquireLease(leaseName, backendExe)
    recordCheck('lease-acquire', { leaseId: lease.leaseId, leaseName })

    const fixture = generateManagedFixtures(lease.dirs.data)
    recordCheck('generate-fixtures', { dataVersion: fixture.dataVersion, message: fixture.expectedSettings.message })

    const up = startInstance(leaseName, backendExe)
    running = true
    recordCheck('instance-up', { leaseId: up.leaseId, webPort: up.ports.web })

    const endpoint = await waitForDevEndpoint(up.ports.web, lease.dirs.data)
    recordCheck('dev-endpoint', { url: endpoint.url, dataDir: endpoint.dataDir })

    await verifySidecarRpc(endpoint, fixture)

    const protect = stopInstance(leaseName)
    running = false
    recordCheck('protect-clean', protect)

    const released = releaseLease(leaseName)
    lease = null
    recordCheck('lease-release', { leaseId: released.leaseId })

    recordCheck('lease-list', assertLeaseAbsent(leaseName, released.leaseId))
  } finally {
    if (lease) {
      if (running) {
        try {
          stopInstance(leaseName)
        } catch (error) {
          warn(`清理时停止实例失败：${errorText(error)}`)
        }
      }
      try {
        releaseLease(leaseName)
      } catch (error) {
        warn(`清理时释放租约失败：${errorText(error)}`)
      }
    }
  }
}

function runSidecarExpectFailure(backendExe, dataDir, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(backendExe, [], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        FW_APP_SESSION_TOKEN: crypto.randomBytes(16).toString('hex'),
        FW_APP_DATA_DIR: dataDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`${label} 未在 ${SIDECAR_EXIT_TIMEOUT_MS}ms 内退出`))
    }, SIDECAR_EXIT_TIMEOUT_MS)
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        reject(new Error(`${label} 预期非零退出，实际退出码 0`))
        return
      }
      resolve({ exitCode: code, stderr: compactOutput(stderr, 400) })
    })
  })
}

async function runNegativeScenario(backendExe) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-ref-verify-testdata-neg-'))
  try {
    const corruptOut = path.join(scratch, 'corrupt-out')
    runTestdata(['generate', '--out', corruptOut, '--topics', 'corrupt-and-legacy', '--json'], '生成冻结异常样本')

    const settingsDir = path.join(corruptOut, 'corrupt-settings')
    const settingsBefore = fs.readFileSync(path.join(settingsDir, 'settings.json'))
    const r1 = await runSidecarExpectFailure(backendExe, settingsDir, 'corrupt-settings')
    assert(fs.readFileSync(path.join(settingsDir, 'settings.json')).equals(settingsBefore), 'corrupt-settings 原字节被改写')
    recordCheck('corrupt-settings', r1)

    const migrationsDir = path.join(corruptOut, 'corrupt-migrations')
    const migrationsBefore = fs.readFileSync(path.join(migrationsDir, '_migrations.json'))
    const r2 = await runSidecarExpectFailure(backendExe, migrationsDir, 'corrupt-migrations')
    assert(fs.readFileSync(path.join(migrationsDir, '_migrations.json')).equals(migrationsBefore), 'corrupt-migrations 原字节被改写')
    recordCheck('corrupt-migrations', r2)

    const futureDir = path.join(corruptOut, 'future-version')
    const r3 = await runSidecarExpectFailure(backendExe, futureDir, 'future-version')
    recordCheck('future-version', r3)

    const cleaned = runTestdata(['clean', '--out', corruptOut, '--json'], '安全清理异常样本目录')
    assert(cleaned.removed === true && !fs.existsSync(corruptOut), 'clean 未删除生成器目录')
    recordCheck('clean-manifest-dir', { removed: true })

    const plainDir = path.join(scratch, 'plain-dir')
    fs.mkdirSync(plainDir, { recursive: true })
    fs.writeFileSync(path.join(plainDir, 'keep.txt'), 'keep\n', 'utf8')
    const rejected = runProcess(process.execPath, [TESTDATA_CLI, 'clean', '--out', plainDir, '--json'])
    assert(rejected.status !== 0 && fs.existsSync(path.join(plainDir, 'keep.txt')), 'clean 未拒绝普通目录')
    recordCheck('clean-reject-plain-dir', { rejected: true })
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}

function buildBackend(tempDir) {
  const backendExe = path.join(tempDir, SIDECAR_EXE_NAME)
  log('编译最新 Go 侧车到临时目录')
  const result = runProcess('go', ['-C', 'backend-go', 'build', '-o', backendExe, '.'], {
    timeoutMs: BACKEND_BUILD_TIMEOUT_MS,
  })
  if (result.status !== 0) {
    throw new Error(`go build 失败（退出码 ${result.status}）：${compactOutput(result.stderr || result.stdout)}`)
  }
  return backendExe
}

async function main() {
  if (process.argv.includes('-h') || process.argv.includes('--help')) {
    process.stdout.write(
      '用法：node .dev-tools/general-verification-tools/verify-testdata/run.mjs\n' +
        '说明：在 eucli-inst 隔离租约内端到端验证 eucli-testdata、真实侧车 RPC 与异常样本反证。\n',
    )
    return 0
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-ref-verify-testdata-bin-'))
  try {
    const backendExe = buildBackend(tempDir)
    await runManagedScenario(backendExe)
    await runNegativeScenario(backendExe)
    log(`全部通过（共 ${checks.length} 项）`)
    return 0
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
  main()
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      warn(`端到端验收失败：${errorText(error)}`)
      process.exitCode = 1
    })
}
