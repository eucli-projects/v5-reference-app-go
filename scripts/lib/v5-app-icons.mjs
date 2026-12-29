import fsSync from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  attachPageTarget,
  evaluate,
  launchHeadlessBrowser,
  resolveBrowserExecutable,
  waitForPageTarget,
} from '../../.dev-tools/common/node-cdp/cdp.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const defaultAppDir = path.resolve(__dirname, '..', '..')

export const ICO_SIZES = Object.freeze([32, 16, 24, 48, 64, 256])
export const RASTER_SIZES = Object.freeze([16, 24, 32, 48, 64, 128, 256, 512, 1024])
export const ICON_OUTPUT_FILES = Object.freeze([
  '32x32.png',
  '128x128.png',
  '128x128@2x.png',
  'icon.png',
  'icon.ico',
  'icon.icns',
])

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ICNS_CHUNKS = Object.freeze([
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
])

const PAGE_TARGET_TIMEOUT_MS = 20_000
const POSIX_BROWSER_CANDIDATES = Object.freeze([
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/microsoft-edge',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
])

const FORBIDDEN_SVG_PATTERNS = Object.freeze([
  { pattern: /<\s*script\b/i, reason: 'SVG 不允许包含 <script> 标签' },
  { pattern: /\bon[a-z]+\s*=/i, reason: 'SVG 不允许包含内联事件属性（on*=）' },
  { pattern: /javascript\s*:/i, reason: 'SVG 不允许包含 javascript: 伪协议' },
  { pattern: /<\s*foreignObject\b/i, reason: 'SVG 不允许包含 <foreignObject> 标签' },
])

export function validateSvgSource(rawSvg) {
  const normalized = String(rawSvg ?? '').replace(/\r\n?/g, '\n').trim()
  if (!normalized) throw new Error('SVG 代码不能为空')
  if (!/<svg\b[\s\S]*?>/i.test(normalized)) {
    throw new Error('SVG 代码缺少合法的 <svg ...> 根元素')
  }
  if (!/<\/\s*svg\s*>/i.test(normalized)) {
    throw new Error('SVG 代码缺少闭合的 </svg> 标签')
  }
  for (const rule of FORBIDDEN_SVG_PATTERNS) {
    if (rule.pattern.test(normalized)) throw new Error(rule.reason)
  }
  return `${normalized}\n`
}

export function ensurePngDimensions(pngBuffer, expectedSize, label = 'png') {
  if (!Buffer.isBuffer(pngBuffer) || pngBuffer.length < 24) {
    throw new Error(`${label}: 不是有效的 PNG 字节流（长度不足）`)
  }
  if (!pngBuffer.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error(`${label}: PNG 文件头签名无效`)
  }
  const ihdrTag = pngBuffer.subarray(12, 16).toString('ascii')
  if (ihdrTag !== 'IHDR') {
    throw new Error(`${label}: PNG 缺少 IHDR 首块（实际 ${ihdrTag}）`)
  }
  const width = pngBuffer.readUInt32BE(16)
  const height = pngBuffer.readUInt32BE(20)
  if (width !== expectedSize || height !== expectedSize) {
    throw new Error(`${label}: PNG 尺寸不符，期望 ${expectedSize}x${expectedSize}，实际 ${width}x${height}`)
  }
  return { width, height }
}

export function encodePngIco(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error('ICO 编码至少需要一个尺寸条目')
  }
  const headerSize = 6
  const dirEntrySize = 16
  let dataOffset = headerSize + entries.length * dirEntrySize
  let totalBytes = dataOffset
  for (const item of entries) {
    ensurePngDimensions(item.png, item.size, `ico(${item.size})`)
    totalBytes += item.png.length
  }

  const out = Buffer.alloc(totalBytes)
  out.writeUInt16LE(0, 0)
  out.writeUInt16LE(1, 2)
  out.writeUInt16LE(entries.length, 4)

  entries.forEach((item, index) => {
    const dirPos = headerSize + index * dirEntrySize
    const dimByte = item.size >= 256 ? 0 : item.size
    out[dirPos] = dimByte
    out[dirPos + 1] = dimByte
    out[dirPos + 2] = 0
    out[dirPos + 3] = 0
    out.writeUInt16LE(1, dirPos + 4)
    out.writeUInt16LE(32, dirPos + 6)
    out.writeUInt32LE(item.png.length, dirPos + 8)
    out.writeUInt32LE(dataOffset, dirPos + 12)
    item.png.copy(out, dataOffset)
    dataOffset += item.png.length
  })
  return out
}

export function encodePngIcns(pngBySize) {
  const chunks = []
  let totalSize = 8
  for (const [fourCC, size] of ICNS_CHUNKS) {
    const png = pngBySize.get(size)
    if (!png) throw new Error(`ICNS 编码缺少 ${size}x${size} PNG（${fourCC}）`)
    ensurePngDimensions(png, size, `icns(${fourCC}:${size})`)
    const chunkLen = 8 + png.length
    const chunk = Buffer.alloc(chunkLen)
    chunk.write(fourCC, 0, 4, 'ascii')
    chunk.writeUInt32BE(chunkLen, 4)
    png.copy(chunk, 8)
    chunks.push(chunk)
    totalSize += chunkLen
  }

  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(totalSize, 4)
  return Buffer.concat([header, ...chunks], totalSize)
}

export function resolveIconBrowserExecutable(env = process.env) {
  const winOrExplicit = resolveBrowserExecutable(env)
  if (winOrExplicit) return winOrExplicit
  for (const candidate of POSIX_BROWSER_CANDIDATES) {
    if (fsSync.existsSync(candidate)) return candidate
  }
  return null
}

function buildRasterizeExpression(svgBase64, sizes) {
  return `(async () => {
    const svgUrl = 'data:image/svg+xml;base64,' + ${JSON.stringify(svgBase64)}
    const sizes = ${JSON.stringify(sizes)}
    const img = new Image()
    await new Promise((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('浏览器无法解码传入的 SVG 图像，请检查 SVG 语法与 xmlns 属性'))
      img.src = svgUrl
    })
    if (!(img.naturalWidth > 0) && !(img.naturalHeight > 0)) {
      throw new Error('SVG 渲染尺寸为 0，请确保根 <svg> 包含有效 viewBox 或宽高')
    }
    const output = {}
    for (const size of sizes) {
      const canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('浏览器 2D Canvas 上下文创建失败')
      ctx.clearRect(0, 0, size, size)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(img, 0, 0, size, size)
      const dataUrl = canvas.toDataURL('image/png')
      output[String(size)] = dataUrl.replace(/^data:image\\/png;base64,/, '')
    }
    return output
  })()`
}

export async function rasterizeSvgWithBrowser(svgText, sizes = RASTER_SIZES, options = {}) {
  const browserPath = options.browserExecutable || resolveIconBrowserExecutable()
  if (!browserPath) {
    throw new Error(
      '未找到可用的 Chromium/Edge 可执行文件用于 SVG 光栅化；可通过 FAST_WINDOW_CDP_BROWSER 指定浏览器路径',
    )
  }

  const profileDir = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-icon-raster-'))
  let browser = null
  let connection = null
  try {
    browser = await launchHeadlessBrowser({
      executablePath: browserPath,
      profileDir,
    })
    const targets = await waitForPageTarget(browser.port, { timeoutMs: PAGE_TARGET_TIMEOUT_MS })
    connection = await attachPageTarget(targets[0])

    const svgBase64 = Buffer.from(svgText, 'utf8').toString('base64')
    const encodedBySize = await evaluate(
      connection,
      buildRasterizeExpression(svgBase64, [...sizes]),
      { awaitPromise: true, returnByValue: true },
    )

    const result = new Map()
    for (const size of sizes) {
      const b64 = encodedBySize?.[String(size)]
      if (typeof b64 !== 'string' || !b64) {
        throw new Error(`SVG 光栅化缺少 ${size}x${size} PNG 输出`)
      }
      const png = Buffer.from(b64, 'base64')
      ensurePngDimensions(png, size, `raster(${size})`)
      result.set(size, png)
    }
    return result
  } finally {
    connection?.close()
    if (browser) await browser.close()
    await fs.rm(profileDir, { recursive: true, force: true })
  }
}

export async function syncV5AppIcons({
  appDir = defaultAppDir,
  svgText,
  dryRun = false,
  rasterize = rasterizeSvgWithBrowser,
} = {}) {
  const resolvedAppDir = path.resolve(appDir)
  const normalizedSvg = validateSvgSource(svgText)

  const svgRelPath = 'assets/icon.svg'
  const plannedFiles = [svgRelPath, ...ICON_OUTPUT_FILES.map(name => `src-tauri/icons/${name}`)]
  if (dryRun) {
    return {
      appDir: resolvedAppDir,
      dryRun: true,
      files: plannedFiles,
      sizes: [...RASTER_SIZES],
    }
  }

  const pngBySize = await rasterize(normalizedSvg, RASTER_SIZES)
  for (const size of RASTER_SIZES) {
    const buf = pngBySize.get(size)
    if (!buf) throw new Error(`光栅化结果缺少 ${size}x${size} PNG`)
    ensurePngDimensions(buf, size, `sync(${size})`)
  }

  const icoBuffer = encodePngIco(ICO_SIZES.map(size => ({ size, png: pngBySize.get(size) })))
  const icnsBuffer = encodePngIcns(pngBySize)

  const assetsDir = path.join(resolvedAppDir, 'assets')
  const iconsDir = path.join(resolvedAppDir, 'src-tauri', 'icons')
  await fs.mkdir(assetsDir, { recursive: true })
  await fs.mkdir(iconsDir, { recursive: true })

  const outputs = [
    [path.join(assetsDir, 'icon.svg'), Buffer.from(normalizedSvg, 'utf8')],
    [path.join(iconsDir, '32x32.png'), pngBySize.get(32)],
    [path.join(iconsDir, '128x128.png'), pngBySize.get(128)],
    [path.join(iconsDir, '128x128@2x.png'), pngBySize.get(256)],
    [path.join(iconsDir, 'icon.png'), pngBySize.get(512)],
    [path.join(iconsDir, 'icon.ico'), icoBuffer],
    [path.join(iconsDir, 'icon.icns'), icnsBuffer],
  ]

  const written = []
  for (const [filePath, content] of outputs) {
    await fs.writeFile(filePath, content)
    written.push({
      file: path.relative(resolvedAppDir, filePath).replaceAll('\\', '/'),
      bytes: content.length,
    })
  }

  return {
    appDir: resolvedAppDir,
    dryRun: false,
    files: plannedFiles,
    written,
  }
}
