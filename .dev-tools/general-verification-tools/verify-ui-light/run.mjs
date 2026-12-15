#!/usr/bin/env node
// 轻量快检档界面自动化验收原子。
//
// 外层：编译（或复用）最新 Go 侧车，交给 eucli-inst 在临时租约内拉起开发桥接，
// 结束后核验零污染、租约回收与留证文件。
// 内层（--inner）：在租约证据目录内用无头 playwright-cli 驱动真实页面，完成
// 打开设置页、修改示例设置并保存、刷新后持久化回环，断言零控制台错误与未捕获异常。
//
// 纯 Node ESM、零第三方依赖；所有等待均为带上限的条件轮询，不使用盲目 sleep。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')
const SCRIPT_PATH = fileURLToPath(import.meta.url)
const IS_WINDOWS = process.platform === 'win32'

const MANIFEST_REL = 'launch/eucli-inst.toml'
const DEV_ENDPOINT_ROUTE = '/__v5_reference_app_go_dev_endpoint'
const SIDECAR_EXE_NAME = 'v5-reference-app-go-backend.exe'
const SCREENSHOT_NAME = 'ui-light-verified.png'
const REPORT_NAME = 'verify-ui-light.report.json'
const BOOTSTRAP_NAME = 'ui-light.bootstrap.js'
const SMOKE_MESSAGE = 'ui-light-smoke-persisted-01'

const HELP_TEXT = `轻量快检档界面自动化验收（verify-ui-light）

用法：
  node .dev-tools/general-verification-tools/verify-ui-light/run.mjs [选项]

选项：
  --backend-exe <path>  复用指定 ${SIDECAR_EXE_NAME}；缺省在 os.tmpdir() 现场编译并在结束后清理
  -h, --help            显示本帮助

外层通过 eucli-inst run 托管 launch/eucli-inst.toml，内层自动以 --inner 运行。
`

function parseArgs(argv) {
  const options = { backendExe: '', inner: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--inner') {
      options.inner = true
      continue
    }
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

function quoteCommandArg(value) {
  const text = String(value)
  if (text === '') return '""'
  if (!/[^A-Za-z0-9_./:=+\\-]/.test(text)) return text
  return `"${text.replaceAll('"', '\\"')}"`
}

function runCommand(command, args, options = {}) {
  const { cwd = REPO_ROOT, ...rest } = options
  const common = {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    ...rest,
  }
  if (IS_WINDOWS) {
    const line = [command, ...args].map(quoteCommandArg).join(' ')
    return spawnSync(line, { ...common, shell: true })
  }
  return spawnSync(command, args, common)
}

function formatCommandFailure(label, result) {
  const stdout = String(result.stdout ?? '').trim()
  const stderr = String(result.stderr ?? '').trim()
  const parts = [`${label} 执行失败（status=${result.status ?? 'null'}）`]
  if (result.error) parts.push(`error=${result.error.message}`)
  if (stderr) parts.push(`stderr:\n${stderr}`)
  if (stdout) parts.push(`stdout:\n${stdout}`)
  return parts.join('\n')
}

function runPlaywrightRaw(session, args, options = {}) {
  return runCommand(
    'playwright-cli',
    ['--json', `-s=${session}`, ...args],
    { cwd: process.cwd(), timeout: 120_000, ...options },
  )
}

function runPlaywrightJson(session, args, options = {}) {
  const result = runPlaywrightRaw(session, args, options)
  if (result.error) throw new Error(formatCommandFailure(`playwright-cli ${args[0]}`, result))
  if (result.status !== 0) throw new Error(formatCommandFailure(`playwright-cli ${args[0]}`, result))
  const payload = JSON.parse(String(result.stdout ?? '').trim() || '{}')
  if (payload.isError) {
    throw new Error(`playwright-cli ${args[0]} 失败：${payload.error ?? '未知错误'}`)
  }
  return payload
}

function evalInPage(session, expression) {
  const payload = runPlaywrightJson(session, ['eval', expression])
  const raw = typeof payload.result === 'string' ? payload.result : JSON.stringify(payload.result)
  if (raw === 'undefined') return undefined
  return JSON.parse(raw)
}

function countConsoleErrors(session) {
  const payload = runPlaywrightJson(session, ['console', 'error'])
  const text = String(payload.result ?? '')
  const match = /Errors:\s*(\d+)/.exec(text)
  if (!match) throw new Error(`无法解析控制台错误统计：${text}`)
  return Number(match[1])
}

async function waitFor(label, probe, { timeoutMs = 60_000, intervalMs = 300 } = {}) {
  const deadline = Date.now() + timeoutMs
  let lastState
  while (Date.now() < deadline) {
    lastState = await probe()
    if (lastState?.ok) return lastState
    await delay(intervalMs)
  }
  throw new Error(`${label} 超时（${timeoutMs}ms）；最后状态：${JSON.stringify(lastState)}`)
}

function readRequiredEnv(name) {
  const value = String(process.env[name] ?? '').trim()
  if (!value) throw new Error(`缺少环境变量 ${name}`)
  return value
}

function readPortEnv(name) {
  const raw = readRequiredEnv(name)
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`环境变量 ${name} 不是合法端口：${raw}`)
  }
  return port
}

function sessionName(leaseId) {
  const safe = leaseId.replace(/[^A-Za-z0-9_-]/g, '_')
  return `v5-ref-ui-light-${safe}`
}

function sameDirectory(left, right) {
  const normalizedLeft = path.resolve(left)
  const normalizedRight = path.resolve(right)
  if (IS_WINDOWS) return normalizedLeft.toLowerCase() === normalizedRight.toLowerCase()
  return normalizedLeft === normalizedRight
}

const READY_EXPRESSION = `() => { const main = document.querySelector('main[data-backend-phase]'); const phase = main ? main.getAttribute('data-backend-phase') : null; const settingsBtn = document.querySelector("button[aria-label='设置']"); return { ready: phase === 'ready' && !!settingsBtn, phase, hasSettingsButton: !!settingsBtn }; }`

const ENSURE_LISTENERS_EXPRESSION = `() => { if (!Array.isArray(window.__fwVerifyErrors)) { window.__fwVerifyErrors = []; window.addEventListener('error', event => { window.__fwVerifyErrors.push({ type: 'error', message: String(event.message || event.error || '') }) }); window.addEventListener('unhandledrejection', event => { window.__fwVerifyErrors.push({ type: 'unhandledrejection', message: String(event.reason || '') }) }) } return true }`

const UNCAUGHT_ERRORS_EXPRESSION = `() => Array.isArray(window.__fwVerifyErrors) ? window.__fwVerifyErrors : []`

const MESSAGE_INPUT_STATE_EXPRESSION = `() => { const input = document.querySelector('.reference-field input'); const saveBtn = Array.from(document.querySelectorAll('button')).find(btn => (btn.textContent || '').trim() === '保存设置'); return { visible: !!input, value: input ? input.value : null, saveDisabled: saveBtn ? saveBtn.disabled : null }; }`

const LAYOUT_AND_TOAST_EXPRESSION = `() => { const panel = document.querySelector('.reference-settings-panel:not([hidden]) .reference-panel'); const saveBtn = Array.from(document.querySelectorAll('button')).find(btn => (btn.textContent || '').trim() === '保存设置'); const viewport = document.querySelector('[data-area=toast-viewport]'); const toast = document.querySelector('[data-toast]'); const inlineErrors = document.querySelectorAll('.reference-error-card, .reference-error-text').length; return { panelY: panel ? panel.getBoundingClientRect().y : null, panelHeight: panel ? panel.getBoundingClientRect().height : null, saveBtnY: saveBtn ? saveBtn.getBoundingClientRect().y : null, inlineErrorCount: inlineErrors, toast: toast ? { name: toast.getAttribute('data-toast'), key: toast.getAttribute('data-toast-key'), kind: toast.getAttribute('data-kind'), instance: toast.getAttribute('data-toast-instance'), text: (toast.textContent || '').trim(), viewportPosition: viewport ? getComputedStyle(viewport).position : null } : null }; }`

const SCROLLBAR_STATE_EXPRESSION = `() => { const page = document.querySelector('.reference-settings-page'); const autoBox = document.querySelector('[data-demo-scroll="auto"]'); const managedBox = document.querySelector('[data-demo-scroll="managed"]'); const managedRoot = managedBox ? managedBox.closest('[data-scroll-area="true"]') : null; const overlayVp = document.querySelector('[data-overlay-scrollbar-viewport="true"]'); const probe = document.createElement('span'); probe.style.color = 'var(--reference-accent)'; document.body.appendChild(probe); const expectedAccent = getComputedStyle(probe).color; probe.remove(); const measureTrack = (el) => { if (!el) return null; const cs = getComputedStyle(el); const bx = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0); const by = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0); return { trackX: Math.round(el.offsetWidth - el.clientWidth - bx), trackY: Math.round(el.offsetHeight - el.clientHeight - by), scrollTop: el.scrollTop, scrollLeft: el.scrollLeft, canY: el.scrollHeight > el.clientHeight + 1, canX: el.scrollWidth > el.clientWidth + 1 }; }; const thumbInfo = (root, axis) => { const el = root ? root.querySelector('[data-scrollbar-thumb="' + axis + '"]') : null; if (!el) return null; const r = el.getBoundingClientRect(); return { width: Math.round(r.width), height: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left), backgroundColor: getComputedStyle(el).backgroundColor }; }; return { expectedAccent, pageGutter: page ? getComputedStyle(page).scrollbarGutter : null, autoBox: measureTrack(autoBox), managedBox: measureTrack(managedBox), overlayViewportPosition: overlayVp ? getComputedStyle(overlayVp).position : null, overlayThumbY: thumbInfo(overlayVp, 'y'), overlayThumbX: thumbInfo(overlayVp, 'x'), managedThumbY: thumbInfo(managedRoot, 'y') }; }`

const APPEARANCE_STATE_EXPRESSION = `() => { const main = document.querySelector('main[data-backend-phase]'); const wpLayer = document.querySelector('[data-wallpaper-layer="true"]'); const wpImg = wpLayer ? wpLayer.querySelector('img') : null; const readout = document.querySelector('[data-wallpaper-readout="true"]'); const rootStyle = getComputedStyle(document.documentElement); return { themePreset: main ? main.getAttribute('data-theme-preset') : null, themeMode: main ? main.getAttribute('data-theme-mode') : null, accent: rootStyle.getPropertyValue('--reference-accent').trim(), canvas: rootStyle.getPropertyValue('--reference-canvas').trim(), wallpaperActive: main ? main.getAttribute('data-wallpaper-active') : null, wallpaperId: wpLayer ? wpLayer.getAttribute('data-wallpaper-id') : null, wallpaperTransform: wpImg ? wpImg.style.transform : null, editorOpen: !!document.querySelector('[data-wallpaper-editor="true"]'), readout: readout ? (readout.textContent || '').trim() : null }; }`

const SLIDER_TRACK_EXPRESSION = `() => { const slider = document.querySelector('[role="slider"]'); const track = slider ? slider.querySelector('[data-slider-track="true"]') : null; const fill = slider ? slider.querySelector('[data-slider-fill="true"]') : null; const probe = document.createElement('span'); probe.style.color = 'var(--reference-accent)'; document.body.appendChild(probe); const expectedAccent = getComputedStyle(probe).color; probe.remove(); const tr = track ? track.getBoundingClientRect() : null; const fr = fill ? fill.getBoundingClientRect() : null; return { hasSlider: !!slider, expectedAccent, track: tr ? { width: Math.round(tr.width), height: Math.round(tr.height), bg: getComputedStyle(track).backgroundColor } : null, fill: fr ? { width: Math.round(fr.width), height: Math.round(fr.height), bg: getComputedStyle(fill).backgroundColor } : null }; }`

const THEME_SWATCH_ALIGN_EXPRESSION = `() => { const cards = Array.from(document.querySelectorAll('.reference-swatch-card')); const heights = cards.map(c => Math.round(c.getBoundingClientRect().height)); return { count: cards.length, minHeight: heights.length ? Math.min(...heights) : 0, maxHeight: heights.length ? Math.max(...heights) : 0 }; }`

const WALLPAPER_EDITOR_LAYOUT_EXPRESSION = `() => { const editor = document.querySelector('[data-wallpaper-editor="true"]'); if (!editor) return null; const body = editor.querySelector('.reference-modal-body'); const stage = editor.querySelector('[data-wallpaper-editor-stage="true"]'); const byText = (label) => Array.from(editor.querySelectorAll('button')).find(b => (b.textContent || '').trim() === label); const rectOf = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) }; }; return { viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, sliderCount: editor.querySelectorAll('[role="slider"]').length, bodyOverflowY: body ? Math.max(0, body.scrollHeight - body.clientHeight) : null, stage: rectOf(stage), zoomOut: rectOf(byText('缩小')), zoomIn: rectOf(byText('放大')), reset: rectOf(byText('重置视角')), cancel: rectOf(byText('取消')), save: rectOf(byText('保存取景')) }; }`

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function writeBootstrapFile(filePath, webPort) {
  const content = `async (page) => {
  await page.addInitScript(() => {
    window.__fwVerifyErrors = []
    window.addEventListener('error', (event) => {
      window.__fwVerifyErrors.push({ type: 'error', message: String(event.message || event.error || '') })
    })
    window.addEventListener('unhandledrejection', (event) => {
      window.__fwVerifyErrors.push({ type: 'unhandledrejection', message: String(event.reason || '') })
    })
  })
  await page.goto('http://127.0.0.1:${webPort}/')
  return true
}
`
  fs.writeFileSync(filePath, content, 'utf8')
}

async function runInner() {
  const webPort = readPortEnv('EUCLI_INST_PORT_WEB')
  const dataDir = readRequiredEnv('EUCLI_INST_DATA_DIR')
  const evidenceDir = readRequiredEnv('EUCLI_INST_EVIDENCE_DIR')
  const leaseId = readRequiredEnv('EUCLI_INST_LEASE_ID')
  const session = sessionName(leaseId)
  const pageUrl = `http://127.0.0.1:${webPort}/`

  fs.mkdirSync(evidenceDir, { recursive: true })
  process.chdir(evidenceDir)

  const report = {
    ok: false,
    leaseId,
    session,
    pageUrl,
    dataDir,
    endpoint: null,
    checks: {},
    details: {},
    consoleErrorCount: null,
    consoleErrorCountBeforeReload: null,
    uncaughtErrors: null,
    screenshot: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  }
  let browserOpened = false

  try {
    const response = await fetch(`http://127.0.0.1:${webPort}${DEV_ENDPOINT_ROUTE}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    const cacheControl = String(response.headers.get('cache-control') ?? '')
    const endpoint = response.ok ? await response.json() : null
    const endpointUrl = String(endpoint?.url ?? '')
    const endpointToken = String(endpoint?.token ?? '')
    const endpointDataDir = String(endpoint?.dataDir ?? '')
    report.endpoint = {
      status: response.status,
      cacheControl,
      url: endpointUrl,
      dataDir: endpointDataDir,
      tokenPresent: endpointToken.length > 0,
    }
    report.checks.devEndpoint =
      response.status === 200 &&
      cacheControl.toLowerCase().includes('no-store') &&
      endpointUrl.startsWith('ws://127.0.0.1:') &&
      endpointToken.length > 0 &&
      endpointDataDir.length > 0 &&
      sameDirectory(endpointDataDir, dataDir)
    if (!report.checks.devEndpoint) {
      throw new Error(`开发桥接端点校验失败：${JSON.stringify(report.endpoint)}`)
    }

    runPlaywrightJson(session, ['open', 'about:blank'])
    browserOpened = true
    runPlaywrightJson(session, ['resize', '1280', '800'])
    writeBootstrapFile(path.join(evidenceDir, BOOTSTRAP_NAME), webPort)
    runPlaywrightJson(session, ['run-code', '--filename', BOOTSTRAP_NAME])
    evalInPage(session, ENSURE_LISTENERS_EXPRESSION)

    const ready = await waitFor('主界面与侧车就绪', async () => {
      const state = evalInPage(session, READY_EXPRESSION)
      return { ok: state?.ready === true, state }
    })
    report.checks.mainReady = true
    report.details.mainReady = ready.state

    runPlaywrightJson(session, ['click', "button[aria-label='设置']"])
    runPlaywrightJson(session, ['click', "button[role='tab']:has-text('示例设置')"])
    await waitFor('示例设置输入框就绪', async () => {
      const state = evalInPage(session, MESSAGE_INPUT_STATE_EXPRESSION)
      return { ok: state?.visible === true && state?.saveDisabled === false, state }
    })
    const beforeSave = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
    runPlaywrightJson(session, ['fill', '.reference-field input', SMOKE_MESSAGE])
    runPlaywrightJson(session, ['click', "button:has-text('保存设置')"])

    await waitFor('设置保存落盘', async () => {
      const state = evalInPage(session, MESSAGE_INPUT_STATE_EXPRESSION)
      return { ok: state?.value === SMOKE_MESSAGE && state?.saveDisabled === false, state }
    })
    const saveToastState = await waitFor('保存成功悬浮 Toast 出现', async () => {
      const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
      const ok =
        state?.toast?.kind === 'success' &&
        state?.toast?.viewportPosition === 'fixed' &&
        String(state?.toast?.text ?? '').includes('示例设置已保存')
      return { ok, state }
    })
    const afterSave = saveToastState.state
    const panelYShift = Math.abs((afterSave.panelY ?? 0) - (beforeSave.panelY ?? 0))
    const panelHeightShift = Math.abs((afterSave.panelHeight ?? 0) - (beforeSave.panelHeight ?? 0))
    const saveBtnYShift = Math.abs((afterSave.saveBtnY ?? 0) - (beforeSave.saveBtnY ?? 0))
    report.details.saveToastLayout = {
      beforeSave,
      afterSave,
      panelYShift,
      panelHeightShift,
      saveBtnYShift,
    }
    report.checks.settingsSaved = true
    report.checks.toastFloatingSuccess = true
    report.checks.zeroInlineErrorBlocks =
      beforeSave.inlineErrorCount === 0 && afterSave.inlineErrorCount === 0
    report.checks.toastZeroLayoutShift =
      panelYShift === 0 && panelHeightShift === 0 && saveBtnYShift === 0

    await waitFor(
      '保存成功悬浮 Toast 自动消失',
      async () => {
        const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
        return { ok: state?.toast === null, state }
      },
      { timeoutMs: 12_000, intervalMs: 200 },
    )
    report.checks.toastAutoDismiss = true

    runPlaywrightJson(session, ['click', "button[role='tab']:has-text('自绘组件')"])
    const sliderTrackState = evalInPage(session, SLIDER_TRACK_EXPRESSION)
    report.details.sliderTrack = sliderTrackState
    report.checks.sliderHasVisibleTrack =
      sliderTrackState?.hasSlider === true &&
      (sliderTrackState?.track?.width ?? 0) >= 100 &&
      (sliderTrackState?.track?.height ?? 0) >= 4 &&
      (sliderTrackState?.fill?.width ?? 0) > 10 &&
      (sliderTrackState?.fill?.height ?? 0) >= 4 &&
      sliderTrackState?.fill?.bg === sliderTrackState?.expectedAccent
    runPlaywrightJson(session, ['screenshot', '--filename', 'ui-light-components.png'])
    const beforeProgress = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
    runPlaywrightJson(session, ['click', "button:has-text('开始进度（1/3）')"])
    const step1 = await waitFor('进度 Toast 1/3', async () => {
      const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
      const ok =
        state?.toast?.key === 'demo-progress' &&
        state?.toast?.kind === 'progress' &&
        String(state?.toast?.text ?? '').includes('1 / 3')
      return { ok, state }
    })
    runPlaywrightJson(session, ['click', "button:has-text('推进进度（2/3）')"])
    const step2 = await waitFor('进度 Toast 2/3 原位更新', async () => {
      const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
      const ok =
        state?.toast?.key === 'demo-progress' &&
        state?.toast?.kind === 'progress' &&
        String(state?.toast?.text ?? '').includes('2 / 3')
      return { ok, state }
    })
    runPlaywrightJson(session, ['click', "button:has-text('完成进度')"])
    const stepDone = await waitFor('进度 Toast 原位切换为完成态', async () => {
      const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
      const ok =
        state?.toast?.key === 'demo-progress' &&
        state?.toast?.kind === 'success' &&
        String(state?.toast?.text ?? '').includes('示例任务已完成')
      return { ok, state }
    })
    const progressInstance1 = step1.state.toast.instance
    const progressInstance2 = step2.state.toast.instance
    const progressInstanceDone = stepDone.state.toast.instance
    const progressShift = Math.abs((stepDone.state.panelY ?? 0) - (beforeProgress.panelY ?? 0))
    report.details.progressToast = {
      instances: [progressInstance1, progressInstance2, progressInstanceDone],
      progressShift,
    }
    report.checks.toastProgressInPlace =
      Boolean(progressInstance1) &&
      progressInstance1 === progressInstance2 &&
      progressInstance1 === progressInstanceDone &&
      progressShift === 0

    await waitFor(
      '进度完成态悬浮 Toast 自动消失',
      async () => {
        const state = evalInPage(session, LAYOUT_AND_TOAST_EXPRESSION)
        return { ok: state?.toast === null, state }
      },
      { timeoutMs: 12_000, intervalMs: 200 },
    )
    report.checks.toastProgressAutoDismiss = true

    const scrollBefore = evalInPage(session, SCROLLBAR_STATE_EXPRESSION)
    evalInPage(
      session,
      `() => { const box = document.querySelector('[data-demo-scroll="auto"]'); if (!box) return false; box.scrollTop = 180; box.scrollLeft = 140; return true; }`,
    )
    const scrollAutoState = await waitFor(
      '全局自动悬浮滚动条双轴出现',
      async () => {
        const state = evalInPage(session, SCROLLBAR_STATE_EXPRESSION)
        const ok =
          state?.overlayViewportPosition === 'fixed' &&
          (state?.overlayThumbY?.height ?? 0) >= 24 &&
          (state?.overlayThumbX?.width ?? 0) >= 24 &&
          state?.overlayThumbY?.backgroundColor === state?.expectedAccent
        return { ok, state }
      },
      { timeoutMs: 10_000, intervalMs: 100 },
    )
    const scrollAfter = scrollAutoState.state
    await waitFor(
      '全局自动悬浮滚动条静止后自动淡出',
      async () => {
        const state = evalInPage(session, SCROLLBAR_STATE_EXPRESSION)
        return { ok: state?.overlayViewportPosition === null, state }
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

    runPlaywrightJson(session, ['click', "button[role='tab']:has-text('主题配色')"])
    const swatchAlign = evalInPage(session, THEME_SWATCH_ALIGN_EXPRESSION)
    report.details.themeSwatchAlign = swatchAlign
    report.checks.themeSwatchesUniformHeight =
      swatchAlign?.count >= 10 &&
      swatchAlign.maxHeight - swatchAlign.minHeight <= 2
    const themeBefore = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
    runPlaywrightJson(session, ['click', "[data-theme-preset='sakura-night']"])
    const themeSwitched = await waitFor('切换深色主题预设生效', async () => {
      const state = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
      const ok =
        state?.themePreset === 'sakura-night' &&
        state?.themeMode === 'dark' &&
        state?.accent !== themeBefore.accent
      return { ok, state }
    })
    runPlaywrightJson(session, ['screenshot', '--filename', 'ui-light-theme.png'])
    report.checks.themePresetSwitch = true

    runPlaywrightJson(session, ['click', "button[role='tab']:has-text('壁纸')"])
    runPlaywrightJson(session, ['click', "[data-wallpaper-preset='builtin-aurora-ribbon']"])
    const wpEnabled = await waitFor('切换并启用多预设壁纸生效', async () => {
      const state = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
      const ok =
        state?.wallpaperActive === 'true' && state?.wallpaperId === 'builtin-aurora-ribbon'
      return { ok, state }
    })
    runPlaywrightJson(session, ['screenshot', '--filename', 'ui-light-wallpaper.png'])
    // 在紧凑窗口尺寸（760x515）下验收壁纸取景弹窗：无多余滑杆，且缩放按钮与保存按钮完全在视口内
    runPlaywrightJson(session, ['resize', '760', '515'])
    runPlaywrightJson(session, ['click', "button:has-text('调整取景')"])
    await waitFor('壁纸取景弹窗打开', async () => {
      const state = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
      return { ok: state?.editorOpen === true, state }
    })
    runPlaywrightJson(session, ['click', "[data-wallpaper-editor='true'] button:has-text('放大')"])
    runPlaywrightJson(session, ['click', "[data-wallpaper-editor='true'] button:has-text('放大')"])
    const zoomedEditor = await waitFor('壁纸取景放大倍率生效', async () => {
      const state = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
      return { ok: Boolean(state?.readout && !state.readout.includes('1.00×')), state }
    })
    const compactEditorLayout = evalInPage(session, WALLPAPER_EDITOR_LAYOUT_EXPRESSION)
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
    runPlaywrightJson(session, ['screenshot', '--filename', 'ui-light-wallpaper-editor-compact.png'])
    runPlaywrightJson(session, ['click', "[data-wallpaper-editor='true'] button:has-text('保存取景')"])
    const wpSaved = await waitFor('壁纸取景保存并关闭弹窗', async () => {
      const state = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
      const ok =
        state?.editorOpen === false &&
        Boolean(state?.wallpaperTransform && !state.wallpaperTransform.includes('scale(1.05)'))
      return { ok, state }
    })
    runPlaywrightJson(session, ['resize', '1280', '800'])
    report.details.appearance = {
      themeBefore,
      themeSwitched: themeSwitched.state,
      wpEnabled: wpEnabled.state,
      zoomedEditor: zoomedEditor.state,
      wpSaved: wpSaved.state,
    }
    report.checks.wallpaperPresetAndZoom = true

    report.details.uncaughtErrorsBeforeReload = evalInPage(session, UNCAUGHT_ERRORS_EXPRESSION)
    report.consoleErrorCountBeforeReload = countConsoleErrors(session)

    runPlaywrightJson(session, ['reload'])
    evalInPage(session, ENSURE_LISTENERS_EXPRESSION)
    await waitFor('刷新后主界面与侧车就绪', async () => {
      const state = evalInPage(session, READY_EXPRESSION)
      return { ok: state?.ready === true, state }
    })
    runPlaywrightJson(session, ['click', "button[aria-label='设置']"])
    runPlaywrightJson(session, ['click', "button[role='tab']:has-text('示例设置')"])
    const persisted = await waitFor('刷新后示例设置持久化', async () => {
      const state = evalInPage(session, MESSAGE_INPUT_STATE_EXPRESSION)
      return { ok: state?.visible === true && state?.value === SMOKE_MESSAGE, state }
    })
    const appearanceAfterReload = evalInPage(session, APPEARANCE_STATE_EXPRESSION)
    report.checks.settingsPersistedAfterReload = true
    report.checks.appearancePersistedAfterReload =
      appearanceAfterReload.themePreset === 'sakura-night' &&
      appearanceAfterReload.themeMode === 'dark' &&
      appearanceAfterReload.wallpaperActive === 'true' &&
      appearanceAfterReload.wallpaperId === 'builtin-aurora-ribbon' &&
      Boolean(appearanceAfterReload.wallpaperTransform && !appearanceAfterReload.wallpaperTransform.includes('scale(1.05)'))
    report.details.settingsPersisted = persisted.state
    report.details.appearanceAfterReload = appearanceAfterReload

    const uncaughtAfterReload = evalInPage(session, UNCAUGHT_ERRORS_EXPRESSION)
    report.details.uncaughtErrorsAfterReload = uncaughtAfterReload
    const beforeReload = Array.isArray(report.details.uncaughtErrorsBeforeReload)
      ? report.details.uncaughtErrorsBeforeReload
      : []
    const afterReload = Array.isArray(uncaughtAfterReload) ? uncaughtAfterReload : []
    report.uncaughtErrors = [...beforeReload, ...afterReload]
    report.checks.noUncaughtErrors = report.uncaughtErrors.length === 0

    const consoleErrorCountAfterReload = countConsoleErrors(session)
    report.consoleErrorCount = Math.max(
      report.consoleErrorCountBeforeReload,
      consoleErrorCountAfterReload,
    )
    report.checks.noConsoleErrors = report.consoleErrorCount === 0

    runPlaywrightJson(session, ['screenshot', '--filename', SCREENSHOT_NAME])
    const screenshotPath = path.join(evidenceDir, SCREENSHOT_NAME)
    const screenshotBytes = fs.existsSync(screenshotPath) ? fs.statSync(screenshotPath).size : 0
    report.screenshot = { file: SCREENSHOT_NAME, bytes: screenshotBytes }
    report.checks.screenshot = screenshotBytes > 1024

    const failedChecks = Object.entries(report.checks).filter(([, value]) => value !== true)
    if (failedChecks.length > 0) {
      throw new Error(`验收项未通过：${failedChecks.map(([name]) => name).join('、')}`)
    }
    report.ok = true
  } catch (error) {
    report.error = String(error?.message || error)
  } finally {
    if (browserOpened) {
      const closeResult = runPlaywrightRaw(session, ['close'], { timeout: 30_000 })
      if (closeResult.error || closeResult.status !== 0) {
        process.stderr.write(
          `[verify-ui-light] 无头浏览器回收告警：${formatCommandFailure('playwright-cli close', closeResult)}\n`,
        )
      }
    }
    report.finishedAt = new Date().toISOString()
    writeJson(path.join(evidenceDir, REPORT_NAME), report)
  }

  if (!report.ok) {
    process.stderr.write(`[verify-ui-light] 内层验收失败：${report.error}\n`)
    return 1
  }
  process.stdout.write(`[verify-ui-light] 内层验收通过：${path.join(evidenceDir, REPORT_NAME)}\n`)
  return 0
}

function buildBackend(tempDir) {
  const backendExe = path.join(tempDir, SIDECAR_EXE_NAME)
  process.stdout.write('[verify-ui-light] 编译最新 Go 侧车到临时目录\n')
  const result = spawnSync(
    'go',
    ['-C', 'backend-go', 'build', '-o', backendExe, '.'],
    {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      windowsHide: true,
    },
  )
  if (result.error) throw new Error(`无法启动 go build：${result.error.message}`)
  if (result.status !== 0) throw new Error(`go build 失败（退出码 ${result.status}）`)
  if (!fs.existsSync(backendExe)) throw new Error(`go build 未产出侧车：${backendExe}`)
  return backendExe
}

function parseRunSummary(output) {
  const lease = /run finished: lease (\S+)/.exec(output)
  const evidence = /^\s*evidence: (.+)$/m.exec(output)
  if (!lease) throw new Error('无法从 eucli-inst 输出解析本次租约标识')
  if (!evidence) throw new Error('无法从 eucli-inst 输出解析证据目录')
  return { leaseId: lease[1], evidenceDir: evidence[1].trim() }
}

function assertLeaseReleased(leaseId) {
  const result = runCommand('eucli-inst', ['ls', '--json'])
  if (result.error) throw new Error(formatCommandFailure('eucli-inst ls --json', result))
  if (result.status !== 0) throw new Error(formatCommandFailure('eucli-inst ls --json', result))
  const payload = JSON.parse(String(result.stdout ?? '').trim() || '{}')
  const leases = Array.isArray(payload.data) ? payload.data : []
  const lingering = leases.find((lease) => lease?.leaseId === leaseId)
  if (lingering) throw new Error(`本次租约未回收：${leaseId}`)
}

async function runOuter(options) {
  let tempDir = null
  let backendExe = options.backendExe ? path.resolve(options.backendExe) : ''
  try {
    if (backendExe) {
      if (!fs.existsSync(backendExe) || !fs.statSync(backendExe).isFile()) {
        throw new Error(`--backend-exe 指向的文件不存在：${backendExe}`)
      }
      process.stdout.write(`[verify-ui-light] 复用侧车：${backendExe}\n`)
    } else {
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5-ref-ui-light-backend-'))
      backendExe = buildBackend(tempDir)
    }

    const command = [
      'run',
      '--repo',
      REPO_ROOT,
      '--manifest',
      MANIFEST_REL,
      '--var',
      `backend_exe=${backendExe}`,
      '--',
      process.execPath,
      SCRIPT_PATH,
      '--inner',
    ]
    process.stdout.write(`[verify-ui-light] 托管运行：eucli-inst ${command.join(' ')}\n`)
    const result = spawnSync('eucli-inst', command, {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    })
    const stdout = String(result.stdout ?? '')
    const stderr = String(result.stderr ?? '')
    if (stdout) process.stdout.write(stdout)
    if (stderr) process.stderr.write(stderr)
    if (result.error) throw new Error(`无法启动 eucli-inst：${result.error.message}`)
    if (result.status !== 0) {
      throw new Error(`eucli-inst run 未通过（退出码 ${result.status}）`)
    }

    const output = `${stdout}\n${stderr}`
    if (!output.includes('protect: clean')) {
      throw new Error('eucli-inst 输出缺少 protect: clean（零污染核验未通过）')
    }
    const { leaseId, evidenceDir } = parseRunSummary(output)
    assertLeaseReleased(leaseId)

    const screenshotPath = path.join(evidenceDir, SCREENSHOT_NAME)
    const screenshotBytes = fs.existsSync(screenshotPath) ? fs.statSync(screenshotPath).size : 0
    if (screenshotBytes <= 1024) {
      throw new Error(`留证截图缺失或小于 1KB：${screenshotPath}（${screenshotBytes} 字节）`)
    }
    const reportPath = path.join(evidenceDir, REPORT_NAME)
    if (!fs.existsSync(reportPath)) {
      throw new Error(`内层留证报告缺失：${reportPath}`)
    }
    const innerReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
    if (innerReport.ok !== true) {
      throw new Error(`内层留证报告未通过：${reportPath}`)
    }

    process.stdout.write(
      `[verify-ui-light] 全部通过：lease=${leaseId} evidence=${evidenceDir} screenshot=${screenshotBytes}B\n`,
    )
    return 0
  } finally {
    if (tempDir) fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

async function main(argv) {
  const options = parseArgs(argv)
  if (options.help) {
    process.stdout.write(HELP_TEXT)
    return 0
  }
  if (options.inner) return await runInner()
  return await runOuter(options)
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    process.stderr.write(`[verify-ui-light] ${String(error?.message || error)}\n`)
    process.exitCode = 2
  })
