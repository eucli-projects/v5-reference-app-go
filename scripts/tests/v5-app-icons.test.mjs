import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  ICON_OUTPUT_FILES,
  ICO_SIZES,
  encodePngIcns,
  encodePngIco,
  ensurePngDimensions,
  syncV5AppIcons,
  validateSvgSource,
} from '../lib/v5-app-icons.mjs'

const SAMPLE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Aurora Pilot">',
  '  <rect x="6" y="6" width="52" height="52" rx="14" fill="#D498AD" />',
  '  <circle cx="32" cy="32" r="14" fill="none" stroke="#FFFFFF" stroke-width="4" />',
  '</svg>',
].join('\n')

function makeFakePng(size, seed = 1) {
  const buf = Buffer.alloc(32)
  // PNG magic signature + IHDR header length/tag + width + height
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  buf.writeUInt32BE(13, 8)
  buf.write('IHDR', 12, 'ascii')
  buf.writeUInt32BE(size, 16)
  buf.writeUInt32BE(size, 20)
  buf.writeUInt32BE(seed, 24)
  return buf
}

function parseIcoEntries(icoBuf) {
  assert.equal(icoBuf.readUInt16LE(0), 0, 'ICO reserved word must be 0')
  assert.equal(icoBuf.readUInt16LE(2), 1, 'ICO type must be 1 (icon)')
  const count = icoBuf.readUInt16LE(4)
  const entries = []
  for (let i = 0; i < count; i += 1) {
    const off = 6 + i * 16
    const width = icoBuf[off] === 0 ? 256 : icoBuf[off]
    const height = icoBuf[off + 1] === 0 ? 256 : icoBuf[off + 1]
    const bytes = icoBuf.readUInt32LE(off + 8)
    const offset = icoBuf.readUInt32LE(off + 12)
    entries.push({
      width,
      height,
      bytes,
      offset,
      payload: icoBuf.subarray(offset, offset + bytes),
    })
  }
  return entries
}

function parseIcnsChunks(icnsBuf) {
  assert.equal(icnsBuf.subarray(0, 4).toString('ascii'), 'icns')
  assert.equal(icnsBuf.readUInt32BE(4), icnsBuf.length)
  const chunks = []
  let pos = 8
  while (pos < icnsBuf.length) {
    const type = icnsBuf.subarray(pos, pos + 4).toString('ascii')
    const length = icnsBuf.readUInt32BE(pos + 4)
    assert.ok(length >= 8 && pos + length <= icnsBuf.length)
    chunks.push({ type, length, payload: icnsBuf.subarray(pos + 8, pos + length) })
    pos += length
  }
  return chunks
}

test('validateSvgSource 规范化合法 SVG 并拒绝非法与危险标签', () => {
  const normalized = validateSvgSource(`\r\n  ${SAMPLE_SVG.replace(/\n/g, '\r\n')}  \r\n`)
  assert.equal(normalized, `${SAMPLE_SVG}\n`)
  assert.ok(!normalized.includes('\r'))

  assert.throws(() => validateSvgSource(''), /不能为空/)
  assert.throws(() => validateSvgSource('<div>not svg</div>'), /<svg/)
  assert.throws(() => validateSvgSource('<svg viewBox="0 0 64 64">'), /<\/svg>/)
  assert.throws(
    () => validateSvgSource('<svg viewBox="0 0 64 64"><script>alert(1)</script></svg>'),
    /script/,
  )
  assert.throws(
    () => validateSvgSource('<svg viewBox="0 0 64 64" onload="alert(1)"><rect width="64" height="64"/></svg>'),
    /事件属性/,
  )
  assert.throws(
    () => validateSvgSource('<svg viewBox="0 0 64 64"><a href="javascript:alert(1)"></a></svg>'),
    /javascript:/,
  )
  assert.throws(
    () => validateSvgSource('<svg viewBox="0 0 64 64"><foreignObject></foreignObject></svg>'),
    /foreignObject/,
  )
})

test('encodePngIco 按 Tauri 6 档尺寸编码标准 PNG-in-ICO', () => {
  const bySize = new Map(ICO_SIZES.map((size, idx) => [size, makeFakePng(size, idx + 1)]))
  const ico = encodePngIco(ICO_SIZES.map(size => ({ size, png: bySize.get(size) })))
  const entries = parseIcoEntries(ico)

  assert.deepEqual(
    entries.map(item => item.width),
    [...ICO_SIZES],
  )
  for (const entry of entries) {
    assert.equal(entry.width, entry.height)
    assert.deepEqual(entry.payload, bySize.get(entry.width))
  }
})

test('encodePngIcns 编码标准多分辨 Apple ICNS 容器', () => {
  const sizes = [16, 32, 64, 128, 256, 512, 1024]
  const bySize = new Map(sizes.map((size, idx) => [size, makeFakePng(size, idx + 10)]))
  const icns = encodePngIcns(bySize)
  const chunks = parseIcnsChunks(icns)

  assert.deepEqual(
    chunks.map(chunk => chunk.type),
    ['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10', 'ic11', 'ic12', 'ic13', 'ic14'],
  )
  assert.deepEqual(chunks.find(c => c.type === 'ic09').payload, bySize.get(512))
  assert.deepEqual(chunks.find(c => c.type === 'ic10').payload, bySize.get(1024))
})

test('syncV5AppIcons dry-run 零写盘；正式模式以真实无头浏览器光栅化全套 6 份桌面图标', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-app-icons-test-'))
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }))

  const dryResult = await syncV5AppIcons({
    appDir: tmpDir,
    svgText: SAMPLE_SVG,
    dryRun: true,
    rasterize: async () => {
      throw new Error('dry-run must not launch browser rasterizer')
    },
  })
  assert.equal(dryResult.dryRun, true)
  assert.deepEqual(dryResult.files, ['assets/icon.svg', ...ICON_OUTPUT_FILES.map(f => `src-tauri/icons/${f}`)])
  await assert.rejects(() => fs.stat(path.join(tmpDir, 'assets', 'icon.svg')))

  // 真实无头浏览器光栅化端到端验证
  const realResult = await syncV5AppIcons({
    appDir: tmpDir,
    svgText: SAMPLE_SVG,
    dryRun: false,
  })
  assert.equal(realResult.dryRun, false)

  const writtenSvg = await fs.readFile(path.join(tmpDir, 'assets', 'icon.svg'), 'utf8')
  assert.equal(writtenSvg, `${SAMPLE_SVG}\n`)

  const iconsDir = path.join(tmpDir, 'src-tauri', 'icons')
  const expectedPngSizes = [
    ['32x32.png', 32],
    ['128x128.png', 128],
    ['128x128@2x.png', 256],
    ['icon.png', 512],
  ]
  for (const [name, size] of expectedPngSizes) {
    const buf = await fs.readFile(path.join(iconsDir, name))
    ensurePngDimensions(buf, size, name)
    assert.ok(buf.length > 200, `${name} 体积过小（${buf.length}B），疑似空白渲染`)
  }

  const icoEntries = parseIcoEntries(await fs.readFile(path.join(iconsDir, 'icon.ico')))
  assert.deepEqual(icoEntries.map(item => item.width), [...ICO_SIZES])
  for (const entry of icoEntries) {
    ensurePngDimensions(entry.payload, entry.width, `icon.ico:${entry.width}`)
  }

  const icnsChunks = parseIcnsChunks(await fs.readFile(path.join(iconsDir, 'icon.icns')))
  assert.ok(icnsChunks.length >= 11)
  ensurePngDimensions(icnsChunks.find(c => c.type === 'ic10').payload, 1024, 'icon.icns:ic10')
})
