import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  assertRepoRoot,
  buildScanArgs,
  parseArgs,
  resolveGitleaksBin,
} from './run.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..', '..')

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fw-verify-secret-scan-'))
}

describe('parseArgs', () => {
  it('缺省模式为 all，root 与 gitleaks-bin 未指定', () => {
    assert.deepEqual(parseArgs([]), {
      root: undefined,
      gitleaksBin: undefined,
      mode: 'all',
      help: false,
    })
  })

  it('解析 --root、--gitleaks-bin 与 --mode', () => {
    const options = parseArgs(['--root', 'some-root', '--gitleaks-bin', 'some-bin', '--mode', 'dir'])
    assert.equal(options.root, 'some-root')
    assert.equal(options.gitleaksBin, 'some-bin')
    assert.equal(options.mode, 'dir')
  })

  it('拒绝未知参数与非法模式', () => {
    assert.throws(() => parseArgs(['--unknown']), /未知参数/)
    assert.throws(() => parseArgs(['--mode', 'files']), /不支持的扫描模式/)
  })
})

describe('resolveGitleaksBin', () => {
  it('--gitleaks-bin > GITLEAKS_BIN > PATH 优先级生效', () => {
    const tempDir = makeTempDir()
    try {
      const fakeBin = path.join(tempDir, 'gitleaks.exe')
      fs.writeFileSync(fakeBin, '')
      assert.equal(
        resolveGitleaksBin({
          explicit: fakeBin,
          env: path.join(tempDir, 'unused.exe'),
          pathEnv: tempDir,
        }),
        fakeBin,
      )
      assert.equal(
        resolveGitleaksBin({
          env: '',
          pathEnv: tempDir,
          platform: 'win32',
          pathDelimiter: ';',
        }),
        fakeBin,
      )
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('buildScanArgs & assertRepoRoot', () => {
  const root = path.resolve('/repo')

  it('all 模式包含 dir / staged / git 且强制带 --redact', () => {
    const commands = buildScanArgs('all', root)
    assert.deepEqual(
      commands.map((command) => command.label),
      ['dir', 'staged', 'git'],
    )
    for (const command of commands) {
      assert.ok(command.args.includes('--no-banner'))
      assert.ok(command.args.includes('--redact'))
    }
  })

  it('缺少标记文件时报错', () => {
    const tempDir = makeTempDir()
    try {
      fs.writeFileSync(path.join(tempDir, 'fw-app.json'), '{}')
      assert.throws(() => assertRepoRoot(tempDir), /缺少 \.gitleaks\.toml/)
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('gitleaks 真实负向反证', () => {
  it('陷阱凭据触发非零退出且输出不含明文', () => {
    const gitleaksBin = resolveGitleaksBin()
    const trapSecret = ['ghp', '_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'].join('')
    const tempDir = makeTempDir()
    try {
      fs.writeFileSync(path.join(tempDir, 'leak.txt'), `访问令牌：${trapSecret}\n`)
      const [command] = buildScanArgs('dir', REPO_ROOT)
      const result = spawnSync(gitleaksBin, [...command.args, '--verbose'], {
        cwd: tempDir,
        encoding: 'utf8',
      })
      assert.equal(result.error, undefined)
      assert.notEqual(result.status, 0)
      const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`
      assert.ok(!output.includes(trapSecret), '扫描输出不得包含陷阱凭据明文')
      assert.match(output, /REDACTED/)
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
