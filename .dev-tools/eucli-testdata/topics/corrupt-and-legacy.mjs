import fs from 'node:fs'
import path from 'node:path'
import { writeJsonAtomic } from '../engine/atomic-file.mjs'
import { TestDataError } from '../engine/errors.mjs'
import { defaultRegistry } from '../engine/registry.mjs'
import { META_FILE, MIGRATIONS_FILE, SETTINGS_FILE, buildBaseDocs } from '../engine/settings-io.mjs'
import { isPlainObject } from '../engine/validation.mjs'

export const CORRUPT_VARIANTS = Object.freeze([
  'corrupt-settings',
  'corrupt-migrations',
  'future-version',
])

function resolveSelectedVariants(customSpecRaw) {
  if (customSpecRaw === null || customSpecRaw === undefined || String(customSpecRaw).trim() === '') {
    return [...CORRUPT_VARIANTS]
  }
  let parsed
  try {
    parsed = JSON.parse(customSpecRaw)
  } catch (error) {
    throw new TestDataError(`corrupt-and-legacy 规格不是合法 JSON：${error.message}`)
  }
  if (!isPlainObject(parsed)) {
    throw new TestDataError('corrupt-and-legacy 规格顶层必须是 JSON 对象')
  }
  const variant = String(parsed.variant ?? 'all-variants').trim()
  if (variant === '' || variant === 'all-variants') return [...CORRUPT_VARIANTS]
  if (!CORRUPT_VARIANTS.includes(variant)) {
    throw new TestDataError(
      `未知变体：${variant}；可选值：all-variants、${CORRUPT_VARIANTS.join('、')}`,
    )
  }
  return [variant]
}

function writeVariantDir(baseDir, variant, context) {
  const dir = path.join(baseDir, variant)
  fs.mkdirSync(dir, { recursive: true })
  const docs = buildBaseDocs({
    dataSchemaVersion: context.dataSchemaVersion,
    dataVersion: context.dataVersion,
    message: context.defaults.message,
    updatedAt: context.baseTimeISO,
  })

  if (variant === 'corrupt-settings') {
    writeJsonAtomic(path.join(dir, META_FILE), docs.meta)
    writeJsonAtomic(path.join(dir, MIGRATIONS_FILE), docs.migrations)
    fs.writeFileSync(path.join(dir, SETTINGS_FILE), '{"schemaVersion":1,"message":"truncated', 'utf8')
    return
  }

  if (variant === 'corrupt-migrations') {
    fs.writeFileSync(path.join(dir, MIGRATIONS_FILE), '{"schemaVersion":1,"applied":[', 'utf8')
    return
  }

  if (variant === 'future-version') {
    writeJsonAtomic(path.join(dir, MIGRATIONS_FILE), {
      schemaVersion: context.dataSchemaVersion,
      dataVersion: context.dataVersion + 1,
      applied: [],
    })
    writeJsonAtomic(path.join(dir, SETTINGS_FILE), docs.settings)
  }
}

export const corruptAndLegacyTopic = {
  name: 'corrupt-and-legacy',
  category: 'legacy',
  description: '冻结异常与未来版本样本（corrupt-settings / corrupt-migrations / future-version）；禁止 --append 或混跑',
  standaloneRaw: true,
  generate(context) {
    const selected = resolveSelectedVariants(context.customSpecRaw)
    for (const variant of selected) {
      writeVariantDir(context.outDir, variant, context)
    }
    return {
      counts: { variants: selected.length },
      notes: [`已生成冻结异常变体：${selected.join('、')}`],
    }
  },
}

defaultRegistry.registerTopic(corruptAndLegacyTopic)
