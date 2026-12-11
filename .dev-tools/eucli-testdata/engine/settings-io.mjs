import fs from 'node:fs'
import path from 'node:path'
import { writeJsonAtomic } from './atomic-file.mjs'
import { TestDataError } from './errors.mjs'
import { assertNonEmptyString, assertPositiveInteger, isPlainObject } from './validation.mjs'

export const SETTINGS_FILE = 'settings.json'
export const META_FILE = '_meta.json'
export const MIGRATIONS_FILE = '_migrations.json'

function readJsonFile(filePath, label) {
  let raw
  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new TestDataError(`读取 ${label} 失败：${filePath}`, { cause: error })
  }
  try {
    return JSON.parse(raw)
  } catch (error) {
    throw new TestDataError(`${label} 不是合法 JSON：${filePath}`, { cause: error })
  }
}

export function buildBaseDocs({ dataSchemaVersion, dataVersion, message, updatedAt }) {
  assertPositiveInteger(dataSchemaVersion, 'dataSchemaVersion')
  assertPositiveInteger(dataVersion, 'dataVersion')
  assertNonEmptyString(message, 'message')
  assertNonEmptyString(updatedAt, 'updatedAt')

  return {
    meta: {
      schemaVersion: dataSchemaVersion,
      dataVersion,
      updatedAt,
    },
    migrations: {
      schemaVersion: dataSchemaVersion,
      dataVersion,
      applied: [],
    },
    settings: {
      schemaVersion: dataSchemaVersion,
      dataVersion,
      message: message.trim(),
      updatedAt,
    },
  }
}

export function validateSettingsDoc(doc, expected) {
  if (!isPlainObject(doc)) throw new TestDataError('settings.json 必须是对象')
  if (doc.schemaVersion !== expected.dataSchemaVersion) {
    throw new TestDataError(`settings.json schemaVersion=${doc.schemaVersion} 与期望 ${expected.dataSchemaVersion} 不一致`)
  }
  if (doc.dataVersion !== expected.dataVersion) {
    throw new TestDataError(`settings.json dataVersion=${doc.dataVersion} 与期望 ${expected.dataVersion} 不一致`)
  }
  assertNonEmptyString(doc.message, 'settings.json message')
  assertNonEmptyString(doc.updatedAt, 'settings.json updatedAt')
  return doc
}

export function validateBaseFiles(outDir, expected) {
  const meta = readJsonFile(path.join(outDir, META_FILE), META_FILE)
  const migrations = readJsonFile(path.join(outDir, MIGRATIONS_FILE), MIGRATIONS_FILE)
  const settings = readJsonFile(path.join(outDir, SETTINGS_FILE), SETTINGS_FILE)

  if (!isPlainObject(meta) || meta.dataVersion !== expected.dataVersion || meta.schemaVersion !== expected.dataSchemaVersion) {
    throw new TestDataError('_meta.json 版本与当前仓库契约不一致')
  }
  if (
    !isPlainObject(migrations) ||
    migrations.dataVersion !== expected.dataVersion ||
    migrations.schemaVersion !== expected.dataSchemaVersion ||
    !Array.isArray(migrations.applied)
  ) {
    throw new TestDataError('_migrations.json 结构或版本与当前仓库契约不一致')
  }
  validateSettingsDoc(settings, expected)
  return { meta, migrations, settings }
}

export function readSettings(outDir, expected) {
  return validateSettingsDoc(readJsonFile(path.join(outDir, SETTINGS_FILE), SETTINGS_FILE), expected)
}

export function writeSettings(outDir, doc, expected) {
  validateSettingsDoc(doc, expected)
  writeJsonAtomic(path.join(outDir, SETTINGS_FILE), doc)
  return doc
}

export function writeBaseFiles(outDir, docs) {
  writeJsonAtomic(path.join(outDir, META_FILE), docs.meta)
  writeJsonAtomic(path.join(outDir, MIGRATIONS_FILE), docs.migrations)
  writeJsonAtomic(path.join(outDir, SETTINGS_FILE), docs.settings)
}
