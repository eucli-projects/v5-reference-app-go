import { TestDataError } from '../engine/errors.mjs'
import { defaultRegistry } from '../engine/registry.mjs'
import { readSettings, writeSettings } from '../engine/settings-io.mjs'
import { isNonEmptyString, isPlainObject } from '../engine/validation.mjs'

function parseCustomSpec(raw, fallbackMessage) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    if (!isNonEmptyString(fallbackMessage)) {
      throw new TestDataError('custom-inject 需要 --custom-json / --custom-file 或预设缺省值')
    }
    return { message: fallbackMessage.trim() }
  }

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new TestDataError(`custom-inject 规格不是合法 JSON：${error.message}`)
  }
  if (!isPlainObject(parsed)) {
    throw new TestDataError('custom-inject 规格顶层必须是 JSON 对象')
  }
  const unknownKeys = Object.keys(parsed).filter((key) => key !== 'message')
  if (unknownKeys.length > 0) {
    throw new TestDataError(`custom-inject 仅支持 message 字段，出现未知字段：${unknownKeys.join('、')}`)
  }
  if (!isNonEmptyString(parsed.message)) {
    throw new TestDataError('custom-inject 规格中的 message 必须是非空字符串')
  }
  return { message: parsed.message.trim() }
}

export const customInjectTopic = {
  name: 'custom-inject',
  category: 'custom',
  description: '按 JSON 规格定向注入 settings.json 的 message，用于人工/AI 排障与端到端回读校验',
  standaloneRaw: false,
  generate(context) {
    const expected = {
      dataSchemaVersion: context.dataSchemaVersion,
      dataVersion: context.dataVersion,
    }
    const fallbackMessage = context.state?.presetDefaults?.message
    const spec = parseCustomSpec(context.customSpecRaw, fallbackMessage)
    const current = readSettings(context.outDir, expected)
    const next = {
      ...current,
      message: spec.message,
      updatedAt: context.baseTimeISO,
    }
    writeSettings(context.outDir, next, expected)
    return {
      counts: { settingsUpdated: 1 },
      notes: [`已注入消息（批次 ${context.batchPrefix}）：${next.message}`],
    }
  },
}

defaultRegistry.registerTopic(customInjectTopic)
