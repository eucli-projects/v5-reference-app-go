#!/usr/bin/env node
// 轻量快检档界面自动化验收原子（零外部依赖原生 CDP + 仓内自隔离会话）。
//
// 在临时隔离会话内编译（或复用）Go 侧车并拉起 dev-web-harness，用无头 Chromium/Edge
// 经原生 CDP 驱动真实页面，完成设置保存、悬浮 Toast、自绘滑块、悬浮滚动条、主题配色、
// 壁纸取景弹窗、刷新持久化回环与零控制台/未捕获异常校验；结束后硬核验端口关闭、
// 哨兵主目录零越界与源码工作区零污染。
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
  reload,
  reserveLoopbackPort,
  resolveBrowserExecutable,
  samePath,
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
const SCREENSHOT_NAME = 'ui-light-verified.png'
const REPORT_NAME = 'verify-ui-light.report.json'
const SMOKE_MESSAGE = 'ui-light-smoke-persisted-01'
const DEV_ENDPOINT_PROBE_TIMEOUT_MS = 5_000

const HELP_TEXT = `轻量快检档界面自动化验收（verify-ui-light）

用法：
  node .dev-tools/general-verification-tools/verify-ui-light/run.mjs [选项]

选项：
  --backend-exe <path>  复用指定 ${SIDECAR_EXE_NAME}；缺省在临时隔离会话内现场编译
  -h, --help            显示本帮助
`

export function parseArgs(argv) {
  const options = { backendExe: '', help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--backend-exe') {
      const value = argv[index + 1]
      if (!value || value.startsWith('-')) throw new Error('参数 --backend-exe 缺少取值')
      options.backendExe = value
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
  process.stdout.write('[verify-ui-light] 编译最新 Go 侧车到临时目录\n')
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

const INIT_ERROR_CAPTURE_SCRIPT = `
window.__fwVerifyErrors = []
window.addEventListener('error', (event) => {
  window.__fwVerifyErrors.push({ type: 'error', message: String(event.message || event.error || '') })
})
window.addEventListener('unhandledrejection', (event) => {
  window.__fwVerifyErrors.push({ type: 'unhandledrejection', message: String(event.reason || '') })
})
`

const READY_EXPRESSION = `(() => {
  const main = document.querySelector('main[data-backend-phase]')
  const phase = main ? main.getAttribute('data-backend-phase') : null
  const settingsBtn = document.querySelector("button[aria-label='设置']")
  return { ready: phase === 'ready' && !!settingsBtn, phase, hasSettingsButton: !!settingsBtn }
})()`

const UNCAUGHT_ERRORS_EXPRESSION = `Array.isArray(window.__fwVerifyErrors) ? window.__fwVerifyErrors : []`

const MESSAGE_INPUT_STATE_EXPRESSION = `(() => {
  const input = document.querySelector('.reference-field input')
  const saveBtn = Array.from(document.querySelectorAll('button')).find(btn => (btn.textContent || '').trim() === '保存设置')
  return { visible: !!input, value: input ? input.value : null, saveDisabled: saveBtn ? saveBtn.disabled : null }
})()`

const LAYOUT_AND_TOAST_EXPRESSION = `(() => {
  const panel = document.querySelector('.reference-settings-panel:not([hidden]) .reference-panel')
  const saveBtn = Array.from(document.querySelectorAll('button')).find(btn => (btn.textContent || '').trim() === '保存设置')
  const viewport = document.querySelector('[data-area=toast-viewport]')
  const toast = document.querySelector('[data-toast]')
  const inlineErrors = document.querySelectorAll('.reference-error-card, .reference-error-text').length
  return {
    panelY: panel ? panel.getBoundingClientRect().y : null,
    panelHeight: panel ? panel.getBoundingClientRect().height : null,
    saveBtnY: saveBtn ? saveBtn.getBoundingClientRect().y : null,
    inlineErrorCount: inlineErrors,
    toast: toast ? {
      name: toast.getAttribute('data-toast'),
      key: toast.getAttribute('data-toast-key'),
      kind: toast.getAttribute('data-kind'),
      instance: toast.getAttribute('data-toast-instance'),
      text: (toast.textContent || '').trim(),
      viewportPosition: viewport ? getComputedStyle(viewport).position : null,
    } : null,
  }
})()`

const SCROLLBAR_STATE_EXPRESSION = `(() => {
  const page = document.querySelector('.reference-settings-page')
  const autoBox = document.querySelector('[data-demo-scroll="auto"]')
  const managedBox = document.querySelector('[data-demo-scroll="managed"]')
  const managedRoot = managedBox ? managedBox.closest('[data-scroll-area="true"]') : null
  const overlayVp = document.querySelector('[data-overlay-scrollbar-viewport="true"]')
  const probe = document.createElement('span')
  probe.style.color = 'var(--reference-accent)'
  document.body.appendChild(probe)
  const expectedAccent = getComputedStyle(probe).color
  probe.remove()
  const measureTrack = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    const bx = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0)
    const by = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
    return {
      trackX: Math.round(el.offsetWidth - el.clientWidth - bx),
      trackY: Math.round(el.offsetHeight - el.clientHeight - by),
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
      canY: el.scrollHeight > el.clientHeight + 1,
      canX: el.scrollWidth > el.clientWidth + 1,
    }
  }
  const thumbInfo = (root, axis) => {
    const el = root ? root.querySelector('[data-scrollbar-thumb="' + axis + '"]') : null
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      width: Math.round(r.width),
      height: Math.round(r.height),
      top: Math.round(r.top),
      left: Math.round(r.left),
      backgroundColor: getComputedStyle(el).backgroundColor,
    }
  }
  return {
    expectedAccent,
    pageGutter: page ? getComputedStyle(page).scrollbarGutter : null,
    autoBox: measureTrack(autoBox),
    managedBox: measureTrack(managedBox),
    overlayViewportPosition: overlayVp ? getComputedStyle(overlayVp).position : null,
    overlayThumbY: thumbInfo(overlayVp, 'y'),
    overlayThumbX: thumbInfo(overlayVp, 'x'),
    managedThumbY: thumbInfo(managedRoot, 'y'),
  }
})()`

const APPEARANCE_STATE_EXPRESSION = `(() => {
  const main = document.querySelector('main[data-backend-phase]')
  const wpLayer = document.querySelector('[data-wallpaper-layer="true"]')
  const wpImg = wpLayer ? wpLayer.querySelector('img') : null
  const readout = document.querySelector('[data-wallpaper-readout="true"]')
  const rootStyle = getComputedStyle(document.documentElement)
  return {
    themePreset: main ? main.getAttribute('data-theme-preset') : null,
    themeMode: main ? main.getAttribute('data-theme-mode') : null,
    accent: rootStyle.getPropertyValue('--reference-accent').trim(),
    canvas: rootStyle.getPropertyValue('--reference-canvas').trim(),
    wallpaperActive: main ? main.getAttribute('data-wallpaper-active') : null,
    wallpaperId: wpLayer ? wpLayer.getAttribute('data-wallpaper-id') : null,
    wallpaperTransform: wpImg ? wpImg.style.transform : null,
    editorOpen: !!document.querySelector('[data-wallpaper-editor="true"]'),
    readout: readout ? (readout.textContent || '').trim() : null,
  }
})()`

const SLIDER_TRACK_EXPRESSION = `(() => {
  const slider = document.querySelector('[role="slider"]')
  const track = slider ? slider.querySelector('[data-slider-track="true"]') : null
  const fill = slider ? slider.querySelector('[data-slider-fill="true"]') : null
  const probe = document.createElement('span')
  probe.style.color = 'var(--reference-accent)'
  document.body.appendChild(probe)
  const expectedAccent = getComputedStyle(probe).color
  probe.remove()
  const tr = track ? track.getBoundingClientRect() : null
  const fr = fill ? fill.getBoundingClientRect() : null
  return {
    hasSlider: !!slider,
    expectedAccent,
    track: tr ? { width: Math.round(tr.width), height: Math.round(tr.height), bg: getComputedStyle(track).backgroundColor } : null,
    fill: fr ? { width: Math.round(fr.width), height: Math.round(fr.height), bg: getComputedStyle(fill).backgroundColor } : null,
  }
})()`

const THEME_SWATCH_ALIGN_EXPRESSION = `(() => {
  const cards = Array.from(document.querySelectorAll('.reference-swatch-card'))
  const heights = cards.map(c => Math.round(c.getBoundingClientRect().height))
  return {
    count: cards.length,
    minHeight: heights.length ? Math.min(...heights) : 0,
    maxHeight: heights.length ? Math.max(...heights) : 0,
  }
})()`

const WALLPAPER_EDITOR_LAYOUT_EXPRESSION = `(() => {
  const editor = document.querySelector('[data-wallpaper-editor="true"]')
  if (!editor) return null
  const body = editor.querySelector('.reference-modal-body')
  const stage = editor.querySelector('[data-wallpaper-editor-stage="true"]')
  const byText = (label) => Array.from(editor.querySelectorAll('button')).find(b => (b.textContent || '').trim() === label)
  const rectOf = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      left: Math.round(r.left),
      right: Math.round(r.right),
      width: Math.round(r.width),
      height: Math.round(r.height),
    }
  }
  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    sliderCount: editor.querySelectorAll('[role="slider"]').length,
    bodyOverflowY: body ? Math.max(0, body.scrollHeight - body.clientHeight) : null,
    stage: rectOf(stage),
    zoomOut: rectOf(byText('缩小')),
    zoomIn: rectOf(byText('放大')),
    reset: rectOf(byText('重置视角')),
    cancel: rectOf(byText('取消')),
    save: rectOf(byText('保存取景')),
  }
})()`

async function waitForDevEndpoint(webPort, dataDir, harness, probeTimeoutMs = DEV_ENDPOINT_PROBE_TIMEOUT_MS) {
  const url = `http://127.0.0.1:${webPort}${DEV_ENDPOINT_ROUTE}`
  return waitForCondition(
    'dev-web 开发桥接端点',
    async () => {
      if (harness.exited()) {
        throw new Error(`dev-web-harness 提前退出：\n${harness.stderr() || harness.stdout()}`)
      }
      let response
      try {
        response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(probeTimeoutMs) })
      } catch {
        return null
      }
      if (!response.ok) return null
      const cacheControl = String(response.headers.get('cache-control') ?? '')
      const endpoint = await response.json()
      const endpointUrl = String(endpoint?.url ?? '')
      const endpointToken = String(endpoint?.token ?? '')
      const endpointDataDir = String(endpoint?.dataDir ?? '')
      const valid =
        cacheControl.toLowerCase().includes('no-store') &&
        endpointUrl.startsWith('ws://127.0.0.1:') &&
        endpointToken.length > 0 &&
        endpointDataDir.length > 0 &&
        samePath(endpointDataDir, dataDir)
      if (!valid) {
        throw new Error(`开发桥接端点校验失败：${JSON.stringify({ status: response.status, cacheControl, endpoint })}`)
      }
      return {
        status: response.status,
        cacheControl,
        url: endpointUrl,
        dataDir: endpointDataDir,
        tokenPresent: true,
      }
    },
    { timeoutMs: 60_000, intervalMs: 250 },
  )
}

async function runVerification(options) {
  const session = createSession('v5-ref-ui-light', { repoRoot: REPO_ROOT })
  let browser = null
  let connection = null
  let diagnostics = null
  let keepOnFailure = false

  const report = {
    ok: false,
    sessionId: session.id,
    pageUrl: null,
    dataDir: session.dataDir,
    endpoint: null,
    checks: {},
    details: {},
    consoleErrors: [],
    uncaughtErrors: [],
    screenshot: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  }

  try {
    let backendExe = options.backendExe ? path.resolve(options.backendExe) : ''
    if (backendExe) {
      if (!fs.existsSync(backendExe) || !fs.statSync(backendExe).isFile()) {
        throw new Error(`--backend-exe 指向的文件不存在：${backendExe}`)
      }
      process.stdout.write(`[verify-ui-light] 复用侧车：${backendExe}\n`)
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

    const endpoint = await waitForDevEndpoint(webPort, session.dataDir, harness)
    const wsPort = Number(new URL(endpoint.url).port)
    if (Number.isInteger(wsPort) && wsPort > 0) session.trackPort(wsPort)
    report.endpoint = endpoint
    report.checks.devEndpoint = true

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

    const ready = await waitForCondition(
      '主界面与侧车就绪',
      async () => {
        const state = await evaluate(connection, READY_EXPRESSION)
        return state?.ready === true ? state : null
      },
      { timeoutMs: 60_000, intervalMs: 200 },
    )
    report.checks.mainReady = true
    report.details.mainReady = ready

    await clickSelector(connection, "button[aria-label='设置']")
    await clickSelector(connection, "button[role='tab']:has-text('示例设置')")
    await waitForCondition(
      '示例设置输入框就绪',
      async () => {
        const state = await evaluate(connection, MESSAGE_INPUT_STATE_EXPRESSION)
        return state?.visible === true && state?.saveDisabled === false ? state : null
      },
      { timeoutMs: 20_000, intervalMs: 150 },
    )
    const beforeSave = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
    await fillSelector(connection, '.reference-field input', SMOKE_MESSAGE)
    await clickSelector(connection, "button:has-text('保存设置')")

    await waitForCondition(
      '设置保存落盘',
      async () => {
        const state = await evaluate(connection, MESSAGE_INPUT_STATE_EXPRESSION)
        return state?.value === SMOKE_MESSAGE && state?.saveDisabled === false ? state : null
      },
      { timeoutMs: 20_000, intervalMs: 150 },
    )
    const afterSave = await waitForCondition(
      '保存成功悬浮 Toast 出现',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        const ok =
          state?.toast?.kind === 'success' &&
          state?.toast?.viewportPosition === 'fixed' &&
          String(state?.toast?.text ?? '').includes('示例设置已保存')
        return ok ? state : null
      },
      { timeoutMs: 20_000, intervalMs: 150 },
    )
    const panelYShift = Math.abs((afterSave.panelY ?? 0) - (beforeSave.panelY ?? 0))
    const panelHeightShift = Math.abs((afterSave.panelHeight ?? 0) - (beforeSave.panelHeight ?? 0))
    const saveBtnYShift = Math.abs((afterSave.saveBtnY ?? 0) - (beforeSave.saveBtnY ?? 0))
    report.details.saveToastLayout = { beforeSave, afterSave, panelYShift, panelHeightShift, saveBtnYShift }
    report.checks.settingsSaved = true
    report.checks.toastFloatingSuccess = true
    report.checks.zeroInlineErrorBlocks =
      beforeSave.inlineErrorCount === 0 && afterSave.inlineErrorCount === 0
    report.checks.toastZeroLayoutShift =
      panelYShift === 0 && panelHeightShift === 0 && saveBtnYShift === 0

    await waitForCondition(
      '保存成功悬浮 Toast 自动消失',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        return state?.toast === null ? state : null
      },
      { timeoutMs: 12_000, intervalMs: 200 },
    )
    report.checks.toastAutoDismiss = true

    await clickSelector(connection, "button[role='tab']:has-text('自绘组件')")
    const sliderTrackState = await evaluate(connection, SLIDER_TRACK_EXPRESSION)
    report.details.sliderTrack = sliderTrackState
    report.checks.sliderHasVisibleTrack =
      sliderTrackState?.hasSlider === true &&
      (sliderTrackState?.track?.width ?? 0) >= 100 &&
      (sliderTrackState?.track?.height ?? 0) >= 4 &&
      (sliderTrackState?.fill?.width ?? 0) > 10 &&
      (sliderTrackState?.fill?.height ?? 0) >= 4 &&
      sliderTrackState?.fill?.bg === sliderTrackState?.expectedAccent

    await captureScreenshot(connection, path.join(session.evidenceDir, 'ui-light-components.png'))
    const beforeProgress = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
    await clickSelector(connection, "button:has-text('开始进度（1/3）')")
    const step1 = await waitForCondition(
      '进度 Toast 1/3',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        return state?.toast?.key === 'demo-progress' &&
          state?.toast?.kind === 'progress' &&
          String(state?.toast?.text ?? '').includes('1 / 3')
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await clickSelector(connection, "button:has-text('推进进度（2/3）')")
    const step2 = await waitForCondition(
      '进度 Toast 2/3 原位更新',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        return state?.toast?.key === 'demo-progress' &&
          state?.toast?.kind === 'progress' &&
          String(state?.toast?.text ?? '').includes('2 / 3')
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await clickSelector(connection, "button:has-text('完成进度')")
    const stepDone = await waitForCondition(
      '进度 Toast 原位切换为完成态',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        return state?.toast?.key === 'demo-progress' &&
          state?.toast?.kind === 'success' &&
          String(state?.toast?.text ?? '').includes('示例任务已完成')
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    const progressInstance1 = step1.toast.instance
    const progressInstance2 = step2.toast.instance
    const progressInstanceDone = stepDone.toast.instance
    const progressShift = Math.abs((stepDone.panelY ?? 0) - (beforeProgress.panelY ?? 0))
    report.details.progressToast = {
      instances: [progressInstance1, progressInstance2, progressInstanceDone],
      progressShift,
    }
    report.checks.toastProgressInPlace =
      Boolean(progressInstance1) &&
      progressInstance1 === progressInstance2 &&
      progressInstance1 === progressInstanceDone &&
      progressShift === 0

    await waitForCondition(
      '进度完成态悬浮 Toast 自动消失',
      async () => {
        const state = await evaluate(connection, LAYOUT_AND_TOAST_EXPRESSION)
        return state?.toast === null ? state : null
      },
      { timeoutMs: 12_000, intervalMs: 200 },
    )
    report.checks.toastProgressAutoDismiss = true

    const scrollBefore = await evaluate(connection, SCROLLBAR_STATE_EXPRESSION)
    await evaluate(
      connection,
      `(() => { const box = document.querySelector('[data-demo-scroll="auto"]'); if (!box) return false; box.scrollTop = 180; box.scrollLeft = 140; return true; })()`,
    )
    const scrollAfter = await waitForCondition(
      '全局自动悬浮滚动条双轴出现',
      async () => {
        const state = await evaluate(connection, SCROLLBAR_STATE_EXPRESSION)
        const ok =
          state?.overlayViewportPosition === 'fixed' &&
          (state?.overlayThumbY?.height ?? 0) >= 24 &&
          (state?.overlayThumbX?.width ?? 0) >= 24 &&
          state?.overlayThumbY?.backgroundColor === state?.expectedAccent
        return ok ? state : null
      },
      { timeoutMs: 10_000, intervalMs: 100 },
    )
    await waitForCondition(
      '全局自动悬浮滚动条静止后自动淡出',
      async () => {
        const state = await evaluate(connection, SCROLLBAR_STATE_EXPRESSION)
        return state?.overlayViewportPosition === null ? state : null
      },
      { timeoutMs: 10_000, intervalMs: 150 },
    )
    report.details.overlayScrollbar = { scrollBefore, scrollAfter }
    report.checks.scrollbarZeroTrackOccupancy =
      scrollBefore.pageGutter !== 'stable' &&
      scrollBefore.autoBox?.trackX === 0 &&
      scrollBefore.autoBox?.trackY === 0 &&
      scrollBefore.managedBox?.trackX === 0 &&
      scrollBefore.managedBox?.trackY === 0
    report.checks.scrollbarAutoOverlayDualAxis =
      scrollAfter.overlayViewportPosition === 'fixed' &&
      (scrollAfter.overlayThumbY?.height ?? 0) >= 24 &&
      (scrollAfter.overlayThumbX?.width ?? 0) >= 24 &&
      scrollAfter.overlayThumbY?.backgroundColor === scrollAfter.expectedAccent
    report.checks.scrollbarAutoFade = true
    report.checks.scrollbarManagedAlwaysVisible =
      (scrollBefore.managedThumbY?.height ?? 0) >= 24 &&
      scrollBefore.managedThumbY?.backgroundColor === scrollBefore.expectedAccent

    await clickSelector(connection, "button[role='tab']:has-text('主题配色')")
    const swatchAlign = await evaluate(connection, THEME_SWATCH_ALIGN_EXPRESSION)
    report.details.themeSwatchAlign = swatchAlign
    report.checks.themeSwatchesUniformHeight =
      swatchAlign?.count >= 10 && swatchAlign.maxHeight - swatchAlign.minHeight <= 2
    const themeBefore = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
    await clickSelector(connection, "[data-theme-preset='sakura-night']")
    const themeSwitched = await waitForCondition(
      '切换深色主题预设生效',
      async () => {
        const state = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
        return state?.themePreset === 'sakura-night' &&
          state?.themeMode === 'dark' &&
          state?.accent !== themeBefore.accent
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await captureScreenshot(connection, path.join(session.evidenceDir, 'ui-light-theme.png'))
    report.checks.themePresetSwitch = true

    await clickSelector(connection, "button[role='tab']:has-text('壁纸')")
    await clickSelector(connection, "[data-wallpaper-preset='builtin-aurora-ribbon']")
    const wpEnabled = await waitForCondition(
      '切换并启用多预设壁纸生效',
      async () => {
        const state = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
        return state?.wallpaperActive === 'true' && state?.wallpaperId === 'builtin-aurora-ribbon'
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await captureScreenshot(connection, path.join(session.evidenceDir, 'ui-light-wallpaper.png'))

    await setViewport(connection, 760, 515)
    await clickSelector(connection, "button:has-text('调整取景')")
    await waitForCondition(
      '壁纸取景弹窗打开',
      async () => {
        const state = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
        return state?.editorOpen === true ? state : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await clickSelector(connection, "[data-wallpaper-editor='true'] button:has-text('放大')")
    await clickSelector(connection, "[data-wallpaper-editor='true'] button:has-text('放大')")
    const zoomedEditor = await waitForCondition(
      '壁纸取景放大倍率生效',
      async () => {
        const state = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
        return state?.readout && !state.readout.includes('1.00×') ? state : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    const compactEditorLayout = await evaluate(connection, WALLPAPER_EDITOR_LAYOUT_EXPRESSION)
    const inViewport = (rect) =>
      Boolean(
        rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top >= 0 &&
          rect.bottom <= compactEditorLayout.viewportHeight &&
          rect.left >= 0 &&
          rect.right <= compactEditorLayout.viewportWidth,
      )
    report.details.compactEditorLayout = compactEditorLayout
    report.checks.wallpaperEditorCompactViewportClean =
      Boolean(compactEditorLayout) &&
      compactEditorLayout.sliderCount === 0 &&
      compactEditorLayout.bodyOverflowY <= 2 &&
      inViewport(compactEditorLayout.stage) &&
      compactEditorLayout.stage.height >= 120 &&
      inViewport(compactEditorLayout.zoomOut) &&
      inViewport(compactEditorLayout.zoomIn) &&
      inViewport(compactEditorLayout.reset) &&
      inViewport(compactEditorLayout.cancel) &&
      inViewport(compactEditorLayout.save) &&
      compactEditorLayout.stage.bottom <= compactEditorLayout.zoomIn.top + 1 &&
      compactEditorLayout.zoomIn.bottom <= compactEditorLayout.save.top + 1

    await captureScreenshot(connection, path.join(session.evidenceDir, 'ui-light-wallpaper-editor-compact.png'))
    await clickSelector(connection, "[data-wallpaper-editor='true'] button:has-text('保存取景')")
    const wpSaved = await waitForCondition(
      '壁纸取景保存并关闭弹窗',
      async () => {
        const state = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
        return state?.editorOpen === false &&
          Boolean(state?.wallpaperTransform && !state.wallpaperTransform.includes('scale(1.05)'))
          ? state
          : null
      },
      { timeoutMs: 15_000, intervalMs: 150 },
    )
    await setViewport(connection, 1280, 800)
    report.details.appearance = { themeBefore, themeSwitched, wpEnabled, zoomedEditor, wpSaved }
    report.checks.wallpaperPresetAndZoom = true

    const uncaughtBeforeReload = await evaluate(connection, UNCAUGHT_ERRORS_EXPRESSION)
    await reload(connection, { ignoreCache: true })
    await waitForCondition(
      '刷新后主界面与侧车就绪',
      async () => {
        const state = await evaluate(connection, READY_EXPRESSION)
        return state?.ready === true ? state : null
      },
      { timeoutMs: 60_000, intervalMs: 200 },
    )
    await clickSelector(connection, "button[aria-label='设置']")
    await clickSelector(connection, "button[role='tab']:has-text('示例设置')")
    const persisted = await waitForCondition(
      '刷新后示例设置持久化',
      async () => {
        const state = await evaluate(connection, MESSAGE_INPUT_STATE_EXPRESSION)
        return state?.visible === true && state?.value === SMOKE_MESSAGE ? state : null
      },
      { timeoutMs: 20_000, intervalMs: 150 },
    )
    const appearanceAfterReload = await evaluate(connection, APPEARANCE_STATE_EXPRESSION)
    report.checks.settingsPersistedAfterReload = true
    report.checks.appearancePersistedAfterReload =
      appearanceAfterReload.themePreset === 'sakura-night' &&
      appearanceAfterReload.themeMode === 'dark' &&
      appearanceAfterReload.wallpaperActive === 'true' &&
      appearanceAfterReload.wallpaperId === 'builtin-aurora-ribbon' &&
      Boolean(
        appearanceAfterReload.wallpaperTransform &&
          !appearanceAfterReload.wallpaperTransform.includes('scale(1.05)'),
      )
    report.details.settingsPersisted = persisted
    report.details.appearanceAfterReload = appearanceAfterReload

    const uncaughtAfterReload = await evaluate(connection, UNCAUGHT_ERRORS_EXPRESSION)
    report.uncaughtErrors = [
      ...(Array.isArray(uncaughtBeforeReload) ? uncaughtBeforeReload : []),
      ...(Array.isArray(uncaughtAfterReload) ? uncaughtAfterReload : []),
      ...diagnostics.pageErrors,
    ]
    report.checks.noUncaughtErrors = report.uncaughtErrors.length === 0

    report.consoleErrors = diagnostics.consoleErrors.slice()
    report.checks.noConsoleErrors = report.consoleErrors.length === 0

    const screenshotBytes = await captureScreenshot(connection, path.join(session.evidenceDir, SCREENSHOT_NAME))
    report.screenshot = { file: SCREENSHOT_NAME, bytes: screenshotBytes }
    report.checks.screenshot = screenshotBytes > 1024

    const failedChecks = Object.entries(report.checks).filter(([, value]) => value !== true)
    if (failedChecks.length > 0) {
      throw new Error(`验收项未通过：${failedChecks.map(([name]) => name).join('、')}`)
    }

    diagnostics.dispose()
    diagnostics = null
    connection.close()
    connection = null
    await browser.close()
    browser = null

    await session.stopAll()
    await session.assertTrackedPortsClosed()
    session.assertSentinelClean('verify-ui-light')
    session.assertWorkspaceClean('verify-ui-light')

    report.ok = true
    report.finishedAt = new Date().toISOString()
    session.writeEvidenceJson(REPORT_NAME, report)
    process.stdout.write(
      `[verify-ui-light] 全部通过：session=${session.id} screenshot=${screenshotBytes}B\n`,
    )
    return 0
  } catch (error) {
    keepOnFailure = true
    report.error = String(error?.message || error)
    report.finishedAt = new Date().toISOString()
    const reportPath = session.writeEvidenceJson(REPORT_NAME, report)
    process.stderr.write(`[verify-ui-light] 验收失败：${report.error}\n`)
    process.stderr.write(`[verify-ui-light] 留证报告：${reportPath}\n`)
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
      process.stderr.write(`[verify-ui-light] ${String(error?.message || error)}\n`)
      process.exitCode = 2
    })
}
