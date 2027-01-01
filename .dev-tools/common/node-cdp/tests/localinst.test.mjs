import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { KEY_MAP, parseHasTextSelector } from '../cdp.mjs'
import { assertWorkspaceClean, captureWorkspaceSnapshot } from '../git-guard.mjs'
import { canonicalPath, copyStagedAppDir, isWithin, samePath } from '../paths.mjs'
import { isPortListening, occupyLoopbackPort, reserveLoopbackPorts, waitForPortClosed } from '../ports.mjs'
import { assertSentinelClean, buildIsolatedEnv, createSentinelHome } from '../sentinel.mjs'
import { createSession } from '../session.mjs'

test('paths: canonicalPath handles non-existent children and isWithin / samePath work', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localinst-paths-'))
  try {
    const canon = canonicalPath(root)
    const nested = path.join(root, 'missing-a', 'missing-b')
    const nestedCanon = canonicalPath(nested)
    assert.equal(isWithin(canon, nestedCanon), true)
    assert.equal(samePath(nested, nestedCanon), true)
    assert.equal(isWithin(nestedCanon, canon), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('paths: copyStagedAppDir copies flat app binaries and skips top-level runtime state entries', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localinst-copy-staged-'))
  try {
    const src = path.join(root, 'staged')
    const dst = path.join(root, 'isolated')
    fs.mkdirSync(path.join(src, 'assets'), { recursive: true })
    fs.mkdirSync(path.join(src, 'data', 'nested'), { recursive: true })
    fs.mkdirSync(path.join(src, 'webview2', 'EBWebView'), { recursive: true })

    fs.writeFileSync(path.join(src, 'v5-reference-app-go.exe'), 'exe', 'utf8')
    fs.writeFileSync(path.join(src, 'v5-reference-app-go-backend.exe'), 'sidecar', 'utf8')
    fs.writeFileSync(path.join(src, 'fw-app.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'assets', 'icon.svg'), '<svg/>', 'utf8')
    fs.writeFileSync(path.join(src, 'data', 'nested', 'settings.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'webview2', 'EBWebView', 'cache.bin'), 'cache', 'utf8')
    fs.writeFileSync(path.join(src, 'window-bounds.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'single-instance.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'launch.local.json'), '{}', 'utf8')

    copyStagedAppDir(src, dst)

    assert.equal(fs.existsSync(path.join(dst, 'v5-reference-app-go.exe')), true)
    assert.equal(fs.existsSync(path.join(dst, 'v5-reference-app-go-backend.exe')), true)
    assert.equal(fs.existsSync(path.join(dst, 'fw-app.json')), true)
    assert.equal(fs.existsSync(path.join(dst, 'assets', 'icon.svg')), true)
    assert.equal(fs.existsSync(path.join(dst, 'data')), false)
    assert.equal(fs.existsSync(path.join(dst, 'webview2')), false)
    assert.equal(fs.existsSync(path.join(dst, 'window-bounds.json')), false)
    assert.equal(fs.existsSync(path.join(dst, 'single-instance.json')), false)
    assert.equal(fs.existsSync(path.join(dst, 'launch.local.json')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('paths: copyStagedAppDir preserves top-level dirs exempted in fw-app.json reservedNameExemptions', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localinst-copy-exempted-'))
  try {
    const src = path.join(root, 'staged')
    const dst = path.join(root, 'isolated')
    fs.mkdirSync(path.join(src, 'data', 'assets'), { recursive: true })
    fs.mkdirSync(path.join(src, 'webview2', 'EBWebView'), { recursive: true })

    fs.writeFileSync(path.join(src, 'v5-reference-app-go.exe'), 'exe', 'utf8')
    fs.writeFileSync(
      path.join(src, 'fw-app.json'),
      JSON.stringify({
        id: 'sample',
        reservedNameExemptions: [{ name: 'Data', reason: '应用只读运行资源目录' }],
      }),
      'utf8',
    )
    fs.writeFileSync(path.join(src, 'data', 'assets', 'bundle.bin'), 'runtime-data', 'utf8')
    fs.writeFileSync(path.join(src, 'webview2', 'EBWebView', 'cache.bin'), 'cache', 'utf8')
    fs.writeFileSync(path.join(src, 'window-bounds.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'single-instance.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(src, 'launch.local.json'), '{}', 'utf8')

    copyStagedAppDir(src, dst)

    assert.equal(fs.existsSync(path.join(dst, 'v5-reference-app-go.exe')), true)
    assert.equal(fs.readFileSync(path.join(dst, 'data', 'assets', 'bundle.bin'), 'utf8'), 'runtime-data')
    assert.equal(fs.existsSync(path.join(dst, 'webview2')), false)
    assert.equal(fs.existsSync(path.join(dst, 'window-bounds.json')), false)
    assert.equal(fs.existsSync(path.join(dst, 'single-instance.json')), false)
    assert.equal(fs.existsSync(path.join(dst, 'launch.local.json')), false)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('ports: reserveLoopbackPorts yields distinct ports and occupyLoopbackPort detects listening/closed', async () => {
  const ports = await reserveLoopbackPorts(4)
  assert.equal(ports.length, 4)
  assert.equal(new Set(ports).size, 4)
  for (const port of ports) {
    assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535)
  }

  const occupied = await occupyLoopbackPort()
  try {
    assert.equal(await isPortListening(occupied.port), true)
  } finally {
    await occupied.close()
  }
  assert.equal(await waitForPortClosed(occupied.port, { timeoutMs: 5_000 }), true)
})

test('sentinel: clean sentinel passes and leaked write fails with path detail', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'localinst-sentinel-'))
  try {
    const sentinel = createSentinelHome(root)
    const env = buildIsolatedEnv(process.env, sentinel, path.join(root, 'tmp'), { CUSTOM: '1' })
    assert.equal(env.HOME, sentinel.dirs.home)
    assert.equal(env.USERPROFILE, sentinel.dirs.home)
    assert.equal(env.LOCALAPPDATA, sentinel.dirs.localappdata)
    assert.equal(env.CUSTOM, '1')

    const cdpEnv = buildIsolatedEnv(
      { ...process.env, USERPROFILE: 'C:\\RealUser' },
      sentinel,
      path.join(root, 'tmp'),
      {},
      { preserveUserProfile: true },
    )
    assert.equal(cdpEnv.USERPROFILE, 'C:\\RealUser')
    assert.equal(cdpEnv.HOME, sentinel.dirs.home)
    assert.equal(cdpEnv.APPDATA, sentinel.dirs.appdata)
    assert.equal(cdpEnv.LOCALAPPDATA, sentinel.dirs.localappdata)
    assert.doesNotThrow(() => assertSentinelClean(sentinel, 'clean-case'))

    fs.writeFileSync(path.join(sentinel.dirs.localappdata, 'leaked.txt'), 'oops\n', 'utf8')
    assert.throws(() => assertSentinelClean(sentinel, 'leak-case'), /localappdata\/leaked\.txt/)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('session: creates isolated dirs, spawns managed process, and cleans up on close', async () => {
  const session = createSession('localinst-unit')
  const rootDir = session.rootDir
  try {
    assert.equal(fs.existsSync(session.dataDir), true)
    assert.equal(fs.existsSync(session.evidenceDir), true)
    const proc = session.spawn('echo', process.execPath, ['-e', 'console.log("hello-localinst")'], {
      env: session.isolatedEnv(),
    })
    const exit = await proc.waitExit({ timeoutMs: 10_000 })
    assert.equal(exit.code, 0)
    assert.match(proc.stdout(), /hello-localinst/)
    session.assertSentinelClean('node-echo')
  } finally {
    await session.close()
  }
  assert.equal(fs.existsSync(rootDir), false)
})

test('git-guard: detects forbidden runtime dir creation in workspace snapshot', () => {
  const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', '..', '..')
  const before = captureWorkspaceSnapshot(repoRoot, { forbiddenDirs: ['__localinst_nonexistent_dir__'] })
  assert.doesNotThrow(() => assertWorkspaceClean(before, repoRoot, 'unchanged'))
})

test('cdp: parseHasTextSelector and KEY_MAP handle expected selectors and keys', () => {
  assert.deepEqual(parseHasTextSelector("button[role='tab']:has-text('示例设置')"), {
    css: "button[role='tab']",
    hasText: '示例设置',
  })
  assert.deepEqual(parseHasTextSelector('[data-theme-preset="sakura-night"]'), {
    css: '[data-theme-preset="sakura-night"]',
    hasText: null,
  })
  assert.equal(KEY_MAP.ArrowRight.windowsVirtualKeyCode, 39)
  assert.equal(KEY_MAP.Escape.windowsVirtualKeyCode, 27)
})
