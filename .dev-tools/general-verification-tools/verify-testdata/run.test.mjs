import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { assertHealthPayload, assertSettingsPayload, parseJsonOutput } from './run.mjs'

describe('verify-testdata 断言工具', () => {
  it('parseJsonOutput 解析合法 JSON 并拒绝空串或非法文本', () => {
    assert.deepEqual(parseJsonOutput('{"ok":true}\n'), { ok: true })
    assert.throws(() => parseJsonOutput('   '), /为空/)
    assert.throws(() => parseJsonOutput('{bad'), /不是合法 JSON/)
  })

  it('assertHealthPayload 校验版本与数据目录', () => {
    const res = assertHealthPayload({ ok: true, dataVersion: 1, dataDir: 'C:\\tmp\\data' }, 1)
    assert.equal(res.ok, true)
    assert.throws(() => assertHealthPayload({ ok: true, dataVersion: 2, dataDir: 'C:\\tmp' }, 1), /dataVersion/)
    assert.throws(() => assertHealthPayload({ ok: false, dataVersion: 1, dataDir: 'C:\\tmp' }, 1), /ok 应为 true/)
  })

  it('assertSettingsPayload 逐字段比对 settings.json', () => {
    const expected = { schemaVersion: 1, dataVersion: 1, message: 'hi', updatedAt: '2026-01-02T00:00:00Z' }
    assert.equal(assertSettingsPayload({ ...expected }, expected).message, 'hi')
    assert.throws(() => assertSettingsPayload({ ...expected, message: 'other' }, expected))
  })
})
