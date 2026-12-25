#!/usr/bin/env node
// verify-testdata：v5-reference-app-go 测试数据生成器端到端验收原子。
//
// 场景 A（仓内自隔离全链路验收）：
//   在 localinst 临时隔离会话内用 eucli-testdata 灌入 fresh-empty 预设，再以
//   --append --topics custom-inject 追加定向消息；通过 dev-web-harness.mjs 拉起真实
//   Go 侧车与 Vite 开发桥接，经真实 WebSocket RPC 核验 reference.health /
//   reference.settings.get / reference.echo；结束后断言端口关闭、哨兵主目录零越界、
//   源码工作区零污染。
//
// 场景 B（冻结异常反证与安全回收）：
//   用真实编译的 Go 侧车实测 corrupt-settings、corrupt-migrations 与 future-version
//   在启动期显式失败且不静默覆盖原损坏字节；最后验证 eucli-testdata clean 的安全回收
//   与非生成器目录拒绝。
//
// 纯 Node ESM、零第三方依赖。

import nodeAssert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  createSession,
  reserveLoopbackPort,
  samePath,
  waitForCondition,
} from '../../common/node-cdp/index.mjs'

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const HARNESS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'dev-web-harness.mjs')

const IS_WINDOWS = process.platform === 'win32'
const SIDECAR_EXE_NAME = IS_WINDOWS ? 'v5-reference-app-go-backend.exe' : 'v5-reference-app-go-backend'
const TESTDATA_EXE_NAME = IS_WINDOWS ? 'eucli-testdata.exe' : 'eucli-testdata'
const DEV_ENDPOINT_ROUTE = '/__v5_reference_app_go_dev_endpoint'
const RPC_PREFIX = 'reference'
const E2E_MESSAGE = 'E2E injected settings message'
const EXPECTED_DATA_VERSION = 1

const BACKEND_BUILD_TIMEOUT_MS = 180_000
const SIDECAR_EXIT_TIMEOUT_MS = 30_000
const DEV_ENDPOINT_TIMEOUT_MS = 60_000
const DEV_ENDPOINT_REQUEST_TIMEOUT_MS = 5_000
const RPC_CONNECT_TIMEOUT_MS = 10_000
const RPC_REQUEST_TIMEOUT_MS = 10_000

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

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function runProcess(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeoutMs ?? 60_000,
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

function runTestdata(testdataExe, args, label) {
  const result = runProcess(testdataExe, args, { timeoutMs: 120_000 })
  if (result.status !== 0) {
    throw new Error(
      `${label}失败（退出码 ${result.status ?? 'null'}）：${compactOutput(result.stderr || result.stdout)}`,
    )
  }
  return args.includes('--json') ? parseJsonOutput(result.stdout, label) : result.stdout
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

      timer = setTimeout(
        () => settle(new Error(`连接侧车 WebSocket 超时（${timeoutMs}ms）：${url}`)),
        timeoutMs,
      )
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

function generateManagedFixtures(testdataExe, dataDir) {
  const fresh = runTestdata(
    testdataExe,
    ['generate', '--out', dataDir, '--repo-root', REPO_ROOT, '--preset', 'fresh-empty', '--json'],
    'fresh-empty 生成',
  )
  assert(Array.isArray(fresh.topics) && fresh.topics.includes('base'), 'fresh-empty 未生成 base 基底')

  const append = runTestdata(
    testdataExe,
    [
      'generate',
      '--out',
      dataDir,
      '--repo-root',
      REPO_ROOT,
      '--append',
      '--topic',
      'custom-inject',
      '--custom-json',
      JSON.stringify({ message: E2E_MESSAGE }),
      '--json',
    ],
    'custom-inject 追加批次生成',
  )
  assert(append.mode === 'append' && append.batchIndex === 2, 'custom-inject 追加批次未复用已有基底')

  const expectedSettings = readJsonFile(path.join(dataDir, 'settings.json'), '生成的 settings.json')
  assert(expectedSettings.message === E2E_MESSAGE, `settings.json message 不匹配：${expectedSettings.message}`)
  return { dataVersion: EXPECTED_DATA_VERSION, expectedSettings }
}

async function waitForDevEndpoint(port, expectedDataDir, harnessProc) {
  const endpointUrl = `http://127.0.0.1:${port}${DEV_ENDPOINT_ROUTE}`
  return waitForCondition(
    'dev-web 开发桥接端点',
    async () => {
      if (harnessProc.exited()) {
        throw new Error(`dev-web-harness 提前退出：${compactOutput(harnessProc.stderr() || harnessProc.stdout())}`)
      }
      let response
      try {
        response = await fetch(endpointUrl, {
          cache: 'no-store',
          signal: AbortSignal.timeout(DEV_ENDPOINT_REQUEST_TIMEOUT_MS),
        })
      } catch {
        return null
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
    { timeoutMs: DEV_ENDPOINT_TIMEOUT_MS, intervalMs: 250 },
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

async function runManagedScenario(backendExe, testdataExe) {
  const session = createSession('v5-ref-verify-app-testdata', { repoRoot: REPO_ROOT })
  try {
    const webPort = session.trackPort(await reserveLoopbackPort())
    const fixture = generateManagedFixtures(testdataExe, session.dataDir)
    recordCheck('generate-fixtures', { dataVersion: fixture.dataVersion, message: fixture.expectedSettings.message })

    const harness = session.spawn(
      'dev-web-harness',
      process.execPath,
      [
        HARNESS_SCRIPT,
        '--web-port',
        String(webPort),
        '--data-dir',
        session.dataDir,
        '--temp-dir',
        session.tempDir,
        '--backend-exe',
        backendExe,
        '--vite-cache-dir',
        path.join(session.tempDir, 'vite-cache'),
      ],
      {
        cwd: REPO_ROOT,
        env: session.isolatedEnv(),
      },
    )
    recordCheck('instance-up', { sessionId: session.id, webPort })

    const endpoint = await waitForDevEndpoint(webPort, session.dataDir, harness)
    const wsPort = Number(new URL(endpoint.url).port)
    if (Number.isInteger(wsPort) && wsPort > 0) session.trackPort(wsPort)
    recordCheck('dev-endpoint', { url: endpoint.url, dataDir: endpoint.dataDir })

    await verifySidecarRpc(endpoint, fixture)

    await session.stopAll()
    await session.assertTrackedPortsClosed()
    session.assertSentinelClean('verify-testdata')
    session.assertWorkspaceClean('verify-testdata')
    recordCheck('isolation-clean', { portsClosed: true, sentinelClean: true, workspaceClean: true })
  } finally {
    await session.close({ verifyPorts: false })
  }
}

function runSidecarExpectFailure(backendExe, dataDir, label) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      backendExe,
      ['-data-dir', dataDir, '-token', crypto.randomBytes(16).toString('hex')],
      {
        cwd: REPO_ROOT,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    )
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

async function runNegativeScenario(backendExe, testdataExe) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-ref-verify-app-testdata-neg-'))
  try {
    const corruptOut = path.join(scratch, 'corrupt-out')
    runTestdata(
      testdataExe,
      ['generate', '--out', corruptOut, '--repo-root', REPO_ROOT, '--topic', 'corrupt-and-legacy', '--json'],
      '生成冻结异常样本',
    )

    const settingsDir = path.join(corruptOut, 'corrupt-settings')
    const settingsBefore = fs.readFileSync(path.join(settingsDir, 'settings.json'))
    const r1 = await runSidecarExpectFailure(backendExe, settingsDir, 'corrupt-settings')
    assert(fs.readFileSync(path.join(settingsDir, 'settings.json')).equals(settingsBefore), 'corrupt-settings 原字节被改写')
    recordCheck('corrupt-settings', r1)

    const migrationsDir = path.join(corruptOut, 'corrupt-migrations')
    const migrationsBefore = fs.readFileSync(path.join(migrationsDir, '_migrations.json'))
    const r2 = await runSidecarExpectFailure(backendExe, migrationsDir, 'corrupt-migrations')
    assert(
      fs.readFileSync(path.join(migrationsDir, '_migrations.json')).equals(migrationsBefore),
      'corrupt-migrations 原字节被改写',
    )
    recordCheck('corrupt-migrations', r2)

    const futureDir = path.join(corruptOut, 'future-version')
    const r3 = await runSidecarExpectFailure(backendExe, futureDir, 'future-version')
    recordCheck('future-version', r3)

    runTestdata(testdataExe, ['clean', '--out', corruptOut, '--repo-root', REPO_ROOT], '安全清理异常样本目录')
    assert(!fs.existsSync(corruptOut), 'clean 未删除生成器目录')
    recordCheck('clean-manifest-dir', { removed: true })

    const plainDir = path.join(scratch, 'plain-dir')
    fs.mkdirSync(plainDir, { recursive: true })
    fs.writeFileSync(path.join(plainDir, 'keep.txt'), 'keep\n', 'utf8')
    const rejected = runProcess(testdataExe, ['clean', '--out', plainDir, '--repo-root', REPO_ROOT])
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

function buildTestdataCli(tempDir) {
  const testdataExe = path.join(tempDir, TESTDATA_EXE_NAME)
  log('编译 Go eucli-testdata CLI 到临时目录')
  const result = runProcess('go', ['-C', '.dev-tools', 'build', '-o', testdataExe, './cmd/eucli-testdata'], {
    timeoutMs: BACKEND_BUILD_TIMEOUT_MS,
  })
  if (result.status !== 0) {
    throw new Error(`go build eucli-testdata 失败（退出码 ${result.status}）：${compactOutput(result.stderr || result.stdout)}`)
  }
  return testdataExe
}

async function main() {
  if (process.argv.includes('-h') || process.argv.includes('--help')) {
    process.stdout.write(
      '用法：node .dev-tools/general-verification-tools/verify-app-testdata/run.mjs\n' +
        '说明：在仓内自隔离会话内端到端验证 Go eucli-testdata、真实侧车 RPC 与异常样本反证。\n',
    )
    return 0
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-ref-verify-app-testdata-bin-'))
  try {
    const backendExe = buildBackend(tempDir)
    const testdataExe = buildTestdataCli(tempDir)
    await runManagedScenario(backendExe, testdataExe)
    await runNegativeScenario(backendExe, testdataExe)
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
