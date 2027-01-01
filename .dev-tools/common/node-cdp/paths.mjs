import fs from 'node:fs'
import path from 'node:path'

const IS_WINDOWS = process.platform === 'win32'

/**
 * Resolve a path and expand Windows 8.3 short-path components via fs.realpathSync.native.
 * If the target does not exist yet, canonicalize its nearest existing ancestor and re-join the tail.
 */
export function canonicalPath(targetPath) {
  const resolved = path.resolve(String(targetPath || ''))
  try {
    return fs.realpathSync.native(resolved)
  } catch {
    const tail = []
    let cursor = resolved
    for (;;) {
      const parent = path.dirname(cursor)
      if (parent === cursor) return resolved
      tail.unshift(path.basename(cursor))
      cursor = parent
      try {
        return path.join(fs.realpathSync.native(cursor), ...tail)
      } catch {
        // Keep walking up until an existing ancestor is found.
      }
    }
  }
}

export function normalizePath(targetPath) {
  const normalized = canonicalPath(targetPath).replaceAll('\\', '/')
  return IS_WINDOWS ? normalized.toLowerCase() : normalized
}

export function normalizeText(value) {
  const text = String(value || '').replaceAll('\\', '/')
  return IS_WINDOWS ? text.toLowerCase() : text
}

export function samePath(left, right) {
  return normalizePath(left) === normalizePath(right)
}

export const STAGED_RUNTIME_TOP_LEVEL_ENTRIES = Object.freeze([
  'data',
  'webview2',
  'window-bounds.json',
  'single-instance.json',
  'launch.local.json',
])

export function isWithin(parent, child) {
  const base = normalizePath(parent).replace(/\/+$/, '')
  const target = normalizePath(child).replace(/\/+$/, '')
  return target === base || target.startsWith(`${base}/`)
}

/**
 * Copy a flat portable staged app directory into an isolated run directory,
 * skipping top-level runtime state entries so prior local runs never contaminate isolated instances.
 */
export function copyStagedAppDir(sourceDir, targetDir, { skipTopLevelEntries = STAGED_RUNTIME_TOP_LEVEL_ENTRIES } = {}) {
  const sourceRoot = path.resolve(sourceDir)
  const skipSet = new Set(Array.from(skipTopLevelEntries, (entry) => String(entry || '').toLowerCase()))
  fs.cpSync(sourceRoot, targetDir, {
    recursive: true,
    filter: (src) => {
      const rel = path.relative(sourceRoot, src)
      if (!rel || rel === '.') return true
      const top = rel.split(path.sep)[0].toLowerCase()
      return !skipSet.has(top)
    },
  })
}
