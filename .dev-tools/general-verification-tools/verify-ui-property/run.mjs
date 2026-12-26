#!/usr/bin/env node
// 界面级随机属性探索原子（零外部依赖原生 CDP + 仓内自隔离会话）。
//
// 以确定性 Mulberry32 伪随机序列驱动无头 Chromium/Edge 连续执行壳级通用交互
// （切换设置页、遍历设置标签、操作数值滑块、保存示例设置、触发悬浮提示、
// 滚动悬浮滚动条、切换主题与壁纸、调整视口、刷新页面），每一步校验硬不变量；
// 失败时保留故障截图、完整动作轨迹与可复现命令。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  addInitScript,
  attachPageTarget,
  captureScreenshot,
  clickSelector,
  collectDiagnostics,
  createSession,
  evaluate,
  fillSelector,
  launchHeadlessBrowser,
  navigate,
  pressKey,
  reload,
  reserveLoopbackPort,
  resolveBrowserExecutable,
  setViewport,
  waitForCondition,
  waitForPageTarget,
} from '../../common/node-cdp/index.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const HARNESS_SCRIPT = path.join(REPO_ROOT, 'scripts', 'dev-web-harness.mjs')
const IS_WINDOWS = process.platform === 'win32'

const DEV_ENDPOINT_ROUTE = '/__v5_reference_app_go_dev_endpoint'
const SIDECAR_EXE_NAME = IS_WINDOWS ? 'v5-reference-app-go-backend.exe' : 'v5-reference-app-go-backend'
const REPORT_NAME = 'verify-ui-property.report.json'
const FINAL_SCREENSHOT_NAME = 'ui-property-final.png'
const FAILURE_SCREENSHOT_NAME = 'ui-property-failure.png'

const DEFAULT_SEED = 20261210
const DEFAULT_STEPS = 20
const DEV_ENDPOINT_PROBE_TIMEOUT_MS = 5_000
const MIN_STEPS = 1
const MAX_STEPS = 500
const SEED_LIMIT = Number.MAX_SAFE_INTEGER

const HELP_TEXT = `界面级随机属性探索（verify-ui-property）

用法：
  node .dev-tools/general-verification-tools/verify-ui-property/run.mjs [选项]

选项：
  --seed <safeInt>      非负安全整数伪随机种子，默认 ${DEFAULT_SEED}
  --steps <1..${MAX_STEPS}>  随机交互步数，默认 ${DEFAULT_STEPS}
  --backend-exe <path>  复用指定 ${SIDECAR_EXE_NAME}；缺省在临时隔离会话内现场编译
  -h, --help            显示本帮助
`

function parseSafeInt(raw, label, { min, max }) {
  const text = String(raw)
  if (!/^\d+$/.test(text)) throw new Error(`参数 ${label} 必须是十进制非负整数，收到：${text}`)
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`参数 ${label} 超出允许范围 ${min}..${max}：${text}`)
  }
  return value
}

export function parseArgs(argv) {
  const options = {
    seed: DEFAULT_SEED,
    steps: DEFAULT_STEPS,
    backendExe: '',
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--seed' || arg === '--steps' || arg === '--backend-exe') {
      const value = argv[index + 1]
      if (!value || value.startsWith('-')) throw new Error(`参数 ${arg} 缺少取值`)
      if (arg === '--seed') options.seed = parseSafeInt(value, '--seed', { min: 0, max: SEED_LIMIT })
      if (arg === '--steps') options.steps = parseSafeInt(value, '--steps', { min: MIN_STEPS, max: MAX_STEPS })
      if (arg === '--backend-exe') options.backendExe = value
      index += 1
      continue
    }
    if (arg === '-h' || arg === '--help') {
      options.help = true
      continue
    }
    throw new Error(`未知参数：${arg}；使用 --help 查看用法`)
  }
  return options
}

function buildBackend(tempDir) {
  const backendExe = path.join(tempDir, SIDECAR_EXE_NAME)
  process.stdout.write('[verify-ui-property] 编译最新 Go 侧车到临时目录\n')
  const result = spawnSync('go', ['-C', 'backend-go', 'build', '-o', backendExe, '.'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    windowsHide: true,
  })
  if (result.error) throw new Error(`无法启动 go build：${result.error.message}`)
  if (result.status !== 0) throw new Error(`go build 失败（退出码 ${result.status}）`)
  if (!fs.existsSync(backendExe)) throw new Error(`go build 未产出侧车：${backendExe}`)
  return backendExe
}

export function mulberry32(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

const INIT_ERROR_CAPTURE_SCRIPT = `
window.__fwPropertyErrors = []
window.addEventListener('error', (event) => {
  window.__fwPropertyErrors.push({ type: 'error', message: String(event.message || event.error || '') })
})
window.addEventListener('unhandledrejection', (event) => {
  window.__fwPropertyErrors.push({ type: 'unhandledrejection', message: String(event.reason || '') })
})
`

const READY_EXPRESSION = `(() => {
  const main = document.querySelector('main[data-backend-phase]')
  const phase = main ? main.getAttribute('data-backend-phase') : null
  const inSettings = !!document.querySelector('[role=tablist]')
  return { ready: phase === 'ready', phase, inSettings }
})()`

const UNCAUGHT_ERRORS_EXPRESSION = `Array.isArray(window.__fwPropertyErrors) ? window.__fwPropertyErrors : []`
const VIEWPORT_EXPRESSION = `({ width: window.innerWidth, height: window.innerHeight })`
const PAGE_STATE_EXPRESSION = `(() => {
  const main = document.querySelector('main[data-backend-phase]')
  const topbar = document.querySelector('[data-area=topbar]')
  const content = document.querySelector('[data-area=content]')
  const root = document.documentElement
  const toastViewport = document.querySelector('[data-area=toast-viewport]')
  const settingsPage = document.querySelector('.reference-settings-page')
  const scrollViewport = document.querySelector('[data-overlay-scrollbar-viewport="true"]')
  return {
    phase: main ? main.getAttribute('data-backend-phase') : null,
    topbarHeight: topbar ? topbar.getBoundingClientRect().height : 0,
    contentHeight: content ? content.getBoundingClientRect().height : 0,
    overflowX: Math.max(0, root.scrollWidth - root.clientWidth),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    visibleButtons: Array.from(document.querySelectorAll('button')).filter(item => item.offsetParent !== null).length,
    inSettings: !!document.querySelector('[role=tablist]'),
    inlineErrorCount: document.querySelectorAll('.reference-error-card, .reference-error-text').length,
    toastPosition: toastViewport ? getComputedStyle(toastViewport).position : null,
    settingsScrollbarGutter: settingsPage ? getComputedStyle(settingsPage).scrollbarGutter : null,
    overlayScrollbarPosition: scrollViewport ? getComputedStyle(scrollViewport).position : null,
  }
})()`

const SETTINGS_TABS = ['概览', '主题配色', '壁纸', '数据', '后台', '示例设置', '自绘组件']
const THEME_PRESET_IDS = [
  'misty-blue',
  'catppuccin-latte',
  'rose-pine-dawn',
  'solarized-paper',
  'moss-green',
  'sakura-night',
  'nord-night',
  'catppuccin-mocha',
  'dracula-neon',
  'kanagawa-wave',
]
const WALLPAPER_PRESET_IDS = ['builtin-misty-peaks', 'builtin-aurora-ribbon', 'builtin-warm-paper']
const VIEWPORTS = [
  [1280, 800],
  [1040, 740],
  [920, 620],
  [760, 680],
]
const SLIDER_KEYS = ['ArrowRight', 'ArrowLeft', 'PageUp', 'PageDown', 'Home', 'End']
const TOAST_DEMO_BUTTONS = ['成功提示', '信息提示', '警告提示', '错误提示']

const ACTION_WEIGHTS = [
  { name: 'toggle_settings_page', weight: 2 },
  { name: 'switch_settings_tab', weight: 4 },
  { name: 'save_example_message', weight: 3 },
  { name: 'adjust_range_slider', weight: 3 },
  { name: 'trigger_toast_demo', weight: 2 },
  { name: 'scroll_overlay_demo', weight: 2 },
  { name: 'switch_theme_preset', weight: 2 },
  { name: 'switch_wallpaper_preset', weight: 2 },
  { name: 'resize_viewport', weight: 2 },
  { name: 'reload_and_verify', weight: 1 },
]

async function waitForReady(connection) {
  return waitForCondition(
    '主界面与侧车就绪',
    async () => {
      const state = await evaluate(connection, READY_EXPRESSION)
      return state?.ready === true ? state : null
    },
    { timeoutMs: 60_000, intervalMs: 200 },
  )
}

async function ensureSettingsOpen(connection) {
  const state = await evaluate(connection, READY_EXPRESSION)
  if (!state?.inSettings) {
    await clickSelector(connection, "button[aria-label='设置']")
  }
}

async function actionToggleSettingsPage({ connection }) {
  const state = await evaluate(connection, READY_EXPRESSION)
  if (state?.inSettings) {
    await clickSelector(connection, "button[aria-label='返回主页']")
    return { target: 'home' }
  }
  await clickSelector(connection, "button[aria-label='设置']")
  return { target: 'settings' }
}

async function actionSwitchSettingsTab({ connection, rng }) {
  await ensureSettingsOpen(connection)
  const label = SETTINGS_TABS[Math.floor(rng() * SETTINGS_TABS.length)]
  await clickSelector(connection, `button[role='tab']:has-text('${label}')`)
  return { tab: label }
}

async function actionSaveExampleMessage({ connection, step, state }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('示例设置')")
  const message = `prop-msg-${String(step).padStart(3, '0')}`
  await fillSelector(connection, '.reference-field input', message)
  await clickSelector(connection, "button:has-text('保存设置')")
  await waitForCondition(
    '示例设置保存完成',
    async () => {
      const val = await evaluate(
        connection,
        `(() => {
          const input = document.querySelector('.reference-field input')
          const btn = Array.from(document.querySelectorAll('button')).find(b => (b.textContent || '').trim() === '保存设置')
          return { value: input ? input.value : null, disabled: btn ? btn.disabled : null }
        })()`,
      )
      return val?.value === message && val?.disabled === false ? val : null
    },
    { timeoutMs: 20_000, intervalMs: 150 },
  )
  state.lastSavedMessage = message
  return { message }
}

async function actionAdjustRangeSlider({ connection, rng }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('自绘组件')")
  await clickSelector(connection, "[role='slider']")
  const key = SLIDER_KEYS[Math.floor(rng() * SLIDER_KEYS.length)]
  await pressKey(connection, key)
  const value = await evaluate(
    connection,
    `Number(document.querySelector("[role='slider']")?.getAttribute('aria-valuenow'))`,
  )
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`滑块值越界：${value}`)
  }
  return { key, value }
}

async function actionTriggerToastDemo({ connection, rng }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('自绘组件')")
  const label = TOAST_DEMO_BUTTONS[Math.floor(rng() * TOAST_DEMO_BUTTONS.length)]
  await clickSelector(connection, `button:has-text('${label}')`)
  const toastState = await waitForCondition(
    `悬浮提示（${label}）出现`,
    async () => {
      const state = await evaluate(
        connection,
        `(() => {
          const toast = document.querySelector('[data-toast]')
          const vp = document.querySelector('[data-area=toast-viewport]')
          const close = document.querySelector("button[aria-label='关闭提示']")
          return {
            visible: !!toast,
            kind: toast ? toast.getAttribute('data-kind') : null,
            position: vp ? getComputedStyle(vp).position : null,
            closable: !!close,
          }
        })()`,
      )
      return state?.visible === true && state?.position === 'fixed' ? state : null
    },
    { timeoutMs: 15_000, intervalMs: 150 },
  )
  let dismissed = false
  if (toastState.closable && rng() < 0.6) {
    await clickSelector(connection, "button[aria-label='关闭提示']")
    dismissed = true
  }
  return { label, kind: toastState.kind, dismissed }
}

async function actionScrollOverlayDemo({ connection, rng }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('自绘组件')")
  const targetTop = Math.floor(rng() * 240) + 20
  const targetLeft = Math.floor(rng() * 140) + 10
  await evaluate(
    connection,
    `(() => { const box = document.querySelector('[data-demo-scroll="auto"]'); if (!box) return false; box.scrollTop = ${targetTop}; box.scrollLeft = ${targetLeft}; return true; })()`,
  )
  const overlay = await waitForCondition(
    '全局悬浮滚动条响应滚动',
    async () => {
      const state = await evaluate(
        connection,
        `(() => {
          const box = document.querySelector('[data-demo-scroll="auto"]')
          const vp = document.querySelector('[data-overlay-scrollbar-viewport="true"]')
          const cs = box ? getComputedStyle(box) : null
          const bx = cs ? (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0) : 0
          const by = cs ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0) : 0
          return {
            position: vp ? getComputedStyle(vp).position : null,
            hasY: !!vp?.querySelector('[data-scrollbar-thumb="y"]'),
            hasX: !!vp?.querySelector('[data-scrollbar-thumb="x"]'),
            trackX: box ? Math.round(box.offsetWidth - box.clientWidth - bx) : -1,
            trackY: box ? Math.round(box.offsetHeight - box.clientHeight - by) : -1,
          }
        })()`,
      )
      return state?.position === 'fixed' && state?.hasY === true && state?.trackX === 0 && state?.trackY === 0
        ? state
        : null
    },
    { timeoutMs: 10_000, intervalMs: 100 },
  )
  return { targetTop, targetLeft, overlay }
}

async function actionSwitchThemePreset({ connection, rng }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('主题配色')")
  const presetId = THEME_PRESET_IDS[Math.floor(rng() * THEME_PRESET_IDS.length)]
  await clickSelector(connection, `[data-theme-preset='${presetId}']`)
  await waitForCondition(
    `切换主题 ${presetId}`,
    async () => {
      const current = await evaluate(connection, `document.querySelector('main')?.getAttribute('data-theme-preset')`)
      return current === presetId ? current : null
    },
    { timeoutMs: 15_000, intervalMs: 150 },
  )
  return { presetId }
}

async function actionSwitchWallpaperPreset({ connection, rng }) {
  await ensureSettingsOpen(connection)
  await clickSelector(connection, "button[role='tab']:has-text('壁纸')")
  const presetId = WALLPAPER_PRESET_IDS[Math.floor(rng() * WALLPAPER_PRESET_IDS.length)]
  await clickSelector(connection, `[data-wallpaper-preset='${presetId}']`)
  return await waitForCondition(
    `切换壁纸 ${presetId}`,
    async () => {
      const state = await evaluate(
        connection,
        `({ active: document.querySelector('main')?.getAttribute('data-wallpaper-active'), id: document.querySelector('[data-wallpaper-layer="true"]')?.getAttribute('data-wallpaper-id') })`,
      )
      return state?.active === 'true' && state?.id === presetId ? state : null
    },
    { timeoutMs: 15_000, intervalMs: 150 },
  )
}

async function actionResizeViewport({ connection, rng }) {
  const [width, height] = VIEWPORTS[Math.floor(rng() * VIEWPORTS.length)]
  await setViewport(connection, width, height)
  const applied = await waitForCondition(
    `视口调整为 ${width}x${height}`,
    async () => {
      const size = await evaluate(connection, VIEWPORT_EXPRESSION)
      return Math.abs(size.width - width) <= 1 && Math.abs(size.height - height) <= 1 ? size : null
    },
    { timeoutMs: 15_000, intervalMs: 100 },
  )
  return { requested: { width, height }, applied }
}

async function actionReloadAndVerify({ connection, state }) {
  await reload(connection, { ignoreCache: true })
  await waitForReady(connection)
  if (state.lastSavedMessage) {
    await ensureSettingsOpen(connection)
    await clickSelector(connection, "button[role='tab']:has-text('示例设置')")
    const val = await waitForCondition(
      '刷新后校验最后保存的消息',
      async () => {
        const current = await evaluate(connection, `document.querySelector('.reference-field input')?.value ?? null`)
        return current === state.lastSavedMessage ? current : null
      },
      { timeoutMs: 20_000, intervalMs: 150 },
    )
    return { reloaded: true, verifiedMessage: val }
  }
  return { reloaded: true, verifiedMessage: null }
}

const ACTION_HANDLERS = {
  toggle_settings_page: actionToggleSettingsPage,
  switch_settings_tab: actionSwitchSettingsTab,
  save_example_message: actionSaveExampleMessage,
  adjust_range_slider: actionAdjustRangeSlider,
  trigger_toast_demo: actionTriggerToastDemo,
  scroll_overlay_demo: actionScrollOverlayDemo,
  switch_theme_preset: actionSwitchThemePreset,
  switch_wallpaper_preset: actionSwitchWallpaperPreset,
  resize_viewport: actionResizeViewport,
  reload_and_verify: actionReloadAndVerify,
}

function pickWeightedAction(rng) {
  const total = ACTION_WEIGHTS.reduce((sum, action) => sum + action.weight, 0)
  let cursor = rng() * total
  for (const action of ACTION_WEIGHTS) {
    cursor -= action.weight
    if (cursor < 0) return action
  }
  return ACTION_WEIGHTS[ACTION_WEIGHTS.length - 1]
}

async function collectInvariants(connection, diagnostics) {
  const pageState = await evaluate(connection, PAGE_STATE_EXPRESSION)
  const uncaughtErrors = [
    ...(await evaluate(connection, UNCAUGHT_ERRORS_EXPRESSION)),
    ...diagnostics.pageErrors,
  ]
  const consoleErrorCount = diagnostics.consoleErrors.length
  const overflowTolerance = Math.max(24, Math.ceil(pageState.viewportWidth * 0.02))
  const checks = {
    noUncaughtErrors: uncaughtErrors.length === 0,
    noConsoleErrors: consoleErrorCount === 0,
    topbarMounted: pageState.topbarHeight > 20,
    contentMounted: pageState.contentHeight > 0,
    backendReady: pageState.phase === 'ready',
    noHorizontalOverflow: pageState.overflowX <= overflowTolerance,
    interactiveControls: pageState.visibleButtons > 0,
    noInlineErrorBlocks: pageState.inlineErrorCount === 0,
    toastFloatingFixed: pageState.toastPosition === null || pageState.toastPosition === 'fixed',
    noScrollbarGutter: pageState.settingsScrollbarGutter !== 'stable',
    overlayScrollbarFixed:
      pageState.overlayScrollbarPosition === null || pageState.overlayScrollbarPosition === 'fixed',
  }
  const failed = Object.entries(checks)
    .filter(([, passed]) => passed !== true)
    .map(([name]) => name)
  return { checks, failed, pageState, uncaughtErrors, consoleErrorCount }
}

async function runVerification(options) {
  const { seed, steps } = options
  const reproduceCommand = `node .dev-tools/general-verification-tools/verify-ui-property/run.mjs --seed ${seed} --steps ${steps}`
  const session = createSession('v5-ref-ui-property', { repoRoot: REPO_ROOT })
  let browser = null
  let connection = null
  let diagnostics = null
  let keepOnFailure = false

  const report = {
    ok: false,
    seed,
    steps,
    sessionId: session.id,
    pageUrl: null,
    dataDir: session.dataDir,
    actionSpace: ACTION_WEIGHTS.map((action) => ({ name: action.name, weight: action.weight })),
    trace: [],
    failedStep: null,
    consoleErrorCount: 0,
    uncaughtErrors: [],
    screenshot: null,
    reproduceCommand,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  }

  const rng = mulberry32(seed)
  const modelState = { lastSavedMessage: null }

  try {
    let backendExe = options.backendExe ? path.resolve(options.backendExe) : ''
    if (backendExe) {
      if (!fs.existsSync(backendExe) || !fs.statSync(backendExe).isFile()) {
        throw new Error(`--backend-exe 指向的文件不存在：${backendExe}`)
      }
      process.stdout.write(`[verify-ui-property] 复用侧车：${backendExe}\n`)
    } else {
      backendExe = buildBackend(session.tempDir)
    }

    const webPort = session.trackPort(await reserveLoopbackPort())
    const pageUrl = `http://127.0.0.1:${webPort}/`
    report.pageUrl = pageUrl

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

    const endpoint = await waitForCondition(
      'dev-web 开发桥接端点',
      async () => {
        if (harness.exited()) {
          throw new Error(`dev-web-harness 提前退出：\n${harness.stderr() || harness.stdout()}`)
        }
        try {
          const response = await fetch(`http://127.0.0.1:${webPort}${DEV_ENDPOINT_ROUTE}`, {
            cache: 'no-store',
            signal: AbortSignal.timeout(DEV_ENDPOINT_PROBE_TIMEOUT_MS),
          })
          return response.ok ? await response.json() : null
        } catch {
          return null
        }
      },
      { timeoutMs: 60_000, intervalMs: 250 },
    )
    const wsPort = Number(new URL(String(endpoint.url)).port)
    if (Number.isInteger(wsPort) && wsPort > 0) session.trackPort(wsPort)

    const browserPath = resolveBrowserExecutable()
    if (!browserPath) {
      throw new Error('未找到可用的 Chromium/Edge 可执行文件；可用 FAST_WINDOW_CDP_BROWSER 指定')
    }
    browser = await launchHeadlessBrowser({
      executablePath: browserPath,
      profileDir: path.join(session.tempDir, 'browser-profile'),
    })
    const targets = await waitForPageTarget(browser.port, { timeoutMs: 20_000 })
    connection = await attachPageTarget(targets[0])
    diagnostics = collectDiagnostics(connection)

    await setViewport(connection, 1280, 800)
    await addInitScript(connection, INIT_ERROR_CAPTURE_SCRIPT)
    await navigate(connection, pageUrl, { timeoutMs: 60_000 })
    await waitForReady(connection)

    for (let step = 1; step <= steps; step += 1) {
      const action = pickWeightedAction(rng)
      const enteredAt = new Date().toISOString()
      const entry = {
        step,
        action: action.name,
        weight: action.weight,
        detail: null,
        checks: null,
        pageState: null,
        uncaughtErrors: [],
        consoleErrorCount: 0,
        error: null,
        enteredAt,
        finishedAt: null,
      }
      report.trace.push(entry)
      try {
        entry.detail = await ACTION_HANDLERS[action.name]({ connection, rng, step, state: modelState })
        await waitForReady(connection)
        const invariants = await collectInvariants(connection, diagnostics)
        entry.checks = invariants.checks
        entry.pageState = invariants.pageState
        entry.uncaughtErrors = invariants.uncaughtErrors
        entry.consoleErrorCount = invariants.consoleErrorCount
        report.consoleErrorCount = Math.max(report.consoleErrorCount, invariants.consoleErrorCount)
        if (invariants.uncaughtErrors.length > 0) {
          report.uncaughtErrors.push(...invariants.uncaughtErrors)
        }
        if (invariants.failed.length > 0) {
          throw new Error(
            `第 ${step} 步（${action.name}）不变量未通过：${invariants.failed.join('、')}；状态：${JSON.stringify(invariants.pageState)}`,
          )
        }
      } catch (error) {
        entry.error = String(error?.message || error)
        entry.finishedAt = new Date().toISOString()
        report.failedStep = step
        throw error
      }
      entry.finishedAt = new Date().toISOString()
    }

    const screenshotBytes = await captureScreenshot(
      connection,
      path.join(session.evidenceDir, FINAL_SCREENSHOT_NAME),
    )
    report.screenshot = { file: FINAL_SCREENSHOT_NAME, bytes: screenshotBytes }
    if (screenshotBytes <= 1024) {
      throw new Error(`终态截图小于 1KB（${screenshotBytes} 字节）`)
    }

    diagnostics.dispose()
    diagnostics = null
    connection.close()
    connection = null
    await browser.close()
    browser = null

    await session.stopAll()
    await session.assertTrackedPortsClosed()
    session.assertSentinelClean('verify-ui-property')
    session.assertWorkspaceClean('verify-ui-property')

    report.ok = true
    report.finishedAt = new Date().toISOString()
    session.writeEvidenceJson(REPORT_NAME, report)
    process.stdout.write(
      `[verify-ui-property] 全部通过：seed=${seed} steps=${steps} session=${session.id} screenshot=${screenshotBytes}B\n`,
    )
    return 0
  } catch (error) {
    keepOnFailure = true
    report.error = String(error?.message || error)
    if (connection) {
      try {
        const bytes = await captureScreenshot(
          connection,
          path.join(session.evidenceDir, FAILURE_SCREENSHOT_NAME),
        )
        report.screenshot = { file: FAILURE_SCREENSHOT_NAME, bytes }
      } catch (screenshotError) {
        process.stderr.write(
          `[verify-ui-property] 故障截图失败：${String(screenshotError?.message || screenshotError)}\n`,
        )
      }
    }
    report.finishedAt = new Date().toISOString()
    const reportPath = session.writeEvidenceJson(REPORT_NAME, report)
    process.stderr.write(`[verify-ui-property] 探索失败：${report.error}\n`)
    process.stderr.write(`[verify-ui-property] 故障留证：${reportPath}\n`)
    process.stderr.write(`[verify-ui-property] 复现命令：${reproduceCommand}\n`)
    return 1
  } finally {
    diagnostics?.dispose()
    connection?.close()
    if (browser) await browser.close()
    await session.close({ keepDir: keepOnFailure, verifyPorts: false })
  }
}

async function main(argv) {
  const options = parseArgs(argv)
  if (options.help) {
    process.stdout.write(HELP_TEXT)
    return 0
  }
  return await runVerification(options)
}

const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code
    })
    .catch((error) => {
      process.stderr.write(`[verify-ui-property] ${String(error?.message || error)}\n`)
      process.exitCode = 2
    })
}
