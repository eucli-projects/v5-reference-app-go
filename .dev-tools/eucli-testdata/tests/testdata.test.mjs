import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { clean } from '../engine/lifecycle.mjs'
import { MANIFEST_FILE, MANIFEST_TOOL, readManifest } from '../engine/manifest.mjs'
import { loadDataContractVersion, resolveRepoRoot, resolveSafeOutDir } from '../engine/paths.mjs'

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url))
const TOOL_DIR = path.resolve(TESTS_DIR, '..')
const CLI_PATH = path.join(TOOL_DIR, 'cli.mjs')
const REPO_ROOT = resolveRepoRoot()

function makeTempDir(prefix = 'v5-ref-testdata-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

describe('路径与安全守卫', () => {
  it('动态读取 Go 源码的数据契约版本与默认消息', () => {
    const contract = loadDataContractVersion(REPO_ROOT)
    assert.equal(contract.dataSchemaVersion, 1)
    assert.equal(contract.dataVersion, 1)
    assert.match(contract.defaults.message, /Hello from/)
  })

  it('拒绝仓库内部、仓库根、上级目录、主目录与当前工作目录', () => {
    assert.throws(() => resolveSafeOutDir(REPO_ROOT, REPO_ROOT), /当前工作目录|仓库根目录/)
    assert.throws(() => resolveSafeOutDir(path.join(REPO_ROOT, 'data'), REPO_ROOT), /仓库根目录内/)
    assert.throws(() => resolveSafeOutDir(path.dirname(REPO_ROOT), REPO_ROOT), /上级目录/)
    assert.throws(() => resolveSafeOutDir(os.homedir(), REPO_ROOT), /主目录/)
    assert.throws(() => resolveSafeOutDir(process.cwd(), REPO_ROOT), /当前工作目录/)
  })
})

describe('CLI 与生命周期', () => {
  it('list --json 返回预设与主题清单', () => {
    const res = runCli(['list', '--json'])
    assert.equal(res.status, 0, res.stderr)
    const payload = JSON.parse(res.stdout)
    assert.equal(payload.ok, true)
    assert.ok(payload.presets.some((item) => item.name === 'fresh-empty'))
    assert.ok(payload.presets.some((item) => item.name === 'custom-demo'))
    assert.ok(payload.topics.some((item) => item.name === 'base'))
    assert.ok(payload.topics.some((item) => item.name === 'custom-inject'))
    assert.ok(payload.topics.some((item) => item.name === 'corrupt-and-legacy'))
  })

  it('支持 fresh -> append -> reset -> clean 全生命周期与逐字节确定性', () => {
    const base = makeTempDir()
    const outA = path.join(base, 'run-a')
    const outB = path.join(base, 'run-b')
    try {
      const a = runCli(['generate', '--out', outA, '--preset', 'custom-demo', '--seed', '42', '--json'])
      const b = runCli(['generate', '--out', outB, '--preset', 'custom-demo', '--seed', '42', '--json'])
      assert.equal(a.status, 0, a.stderr)
      assert.equal(b.status, 0, b.stderr)

      for (const file of ['_meta.json', '_migrations.json', 'settings.json', MANIFEST_FILE]) {
        assert.deepEqual(
          fs.readFileSync(path.join(outA, file)),
          fs.readFileSync(path.join(outB, file)),
          `${file} 必须逐字节确定性一致`,
        )
      }

      const append = runCli([
        'generate',
        '--out',
        outA,
        '--append',
        '--topics',
        'custom-inject',
        '--custom-json',
        JSON.stringify({ message: 'appended-message' }),
        '--json',
      ])
      assert.equal(append.status, 0, append.stderr)
      const appendRes = JSON.parse(append.stdout)
      assert.equal(appendRes.reused, true)
      assert.equal(appendRes.batchIndex, 2)
      const settings = JSON.parse(fs.readFileSync(path.join(outA, 'settings.json'), 'utf8'))
      assert.equal(settings.message, 'appended-message')

      const reset = runCli(['generate', '--out', outA, '--reset', '--preset', 'fresh-empty', '--json'])
      assert.equal(reset.status, 0, reset.stderr)
      const manifest = readManifest(outA)
      assert.equal(manifest.tool, MANIFEST_TOOL)
      assert.equal(manifest.batches.length, 1)

      const cleaned = runCli(['clean', '--out', outA, '--json'])
      assert.equal(cleaned.status, 0, cleaned.stderr)
      assert.equal(fs.existsSync(outA), false)
    } finally {
      fs.rmSync(base, { recursive: true, force: true })
    }
  })

  it('拒绝清理普通目录与 standaloneRaw 混跑或追加', () => {
    const plain = makeTempDir('v5-ref-plain-')
    const corruptDir = path.join(makeTempDir('v5-ref-corrupt-'), 'out')
    try {
      fs.writeFileSync(path.join(plain, 'note.txt'), 'keep me\n', 'utf8')
      assert.throws(() => clean({ outDir: plain, root: REPO_ROOT }), /缺少本工具清单/)
      assert.equal(fs.existsSync(path.join(plain, 'note.txt')), true)

      const gen = runCli(['generate', '--out', corruptDir, '--topics', 'corrupt-and-legacy', '--json'])
      assert.equal(gen.status, 0, gen.stderr)
      assert.equal(fs.existsSync(path.join(corruptDir, 'corrupt-settings', 'settings.json')), true)
      assert.equal(fs.existsSync(path.join(corruptDir, 'corrupt-migrations', '_migrations.json')), true)
      assert.equal(fs.existsSync(path.join(corruptDir, 'future-version', '_migrations.json')), true)

      const appendRejected = runCli([
        'generate',
        '--out',
        corruptDir,
        '--append',
        '--topics',
        'corrupt-and-legacy',
        '--json',
      ])
      assert.equal(appendRejected.status, 1)
    } finally {
      fs.rmSync(plain, { recursive: true, force: true })
      fs.rmSync(path.dirname(corruptDir), { recursive: true, force: true })
    }
  })
})
