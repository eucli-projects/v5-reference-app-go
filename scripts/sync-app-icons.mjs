#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { scriptArgs } from './lib/v5-cli-args.mjs'
import { defaultAppDir, syncV5AppIcons } from './lib/v5-app-icons.mjs'

function usage() {
  process.stdout.write(
    [
      '用法：node scripts/sync-app-icons.mjs [选项]',
      '',
      '根据传入 SVG 代码（或当前 assets/icon.svg）自动生成全套 6 份 Tauri 桌面图标：',
      '  src-tauri/icons/{32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico, icon.icns}',
      '',
      '选项：',
      '  --svg <svgCode>     直接传入 SVG 代码字符串（自动写入 assets/icon.svg 并生成全套图标）',
      '  --svg-file <path>   从指定 .svg 文件读取 SVG 代码',
      '  --svg-stdin         从标准输入读取 SVG 代码',
      '  --target-dir <dir>  指定目标应用目录（默认当前仓库根目录）',
      '  --dry-run           仅校验 SVG 与预览输出清单，不写盘',
      '  -h, --help          显示本帮助',
      '',
      '缺省不传 --svg / --svg-file / --svg-stdin 时，读取目标目录下现有的 assets/icon.svg 重新生成全套桌面图标。',
      '',
    ].join('\n'),
  )
}

function parseArgs(argv) {
  const out = {
    svg: null,
    svgFile: null,
    svgStdin: false,
    targetDir: defaultAppDir,
    dryRun: false,
    help: false,
  }
  const readValue = (flag, index) => {
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`参数 ${flag} 缺少取值`)
    }
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      out.help = true
    } else if (arg === '--svg') {
      out.svg = readValue(arg, i)
      i += 1
    } else if (arg === '--svg-file') {
      out.svgFile = readValue(arg, i)
      i += 1
    } else if (arg === '--svg-stdin') {
      out.svgStdin = true
    } else if (arg === '--target-dir') {
      out.targetDir = path.resolve(readValue(arg, i))
      i += 1
    } else if (arg === '--dry-run') {
      out.dryRun = true
    } else {
      throw new Error(`未知参数：${arg}；使用 --help 查看用法`)
    }
  }
  const sourceCount = Number(out.svg !== null) + Number(out.svgFile !== null) + Number(out.svgStdin)
  if (sourceCount > 1) {
    throw new Error('--svg、--svg-file、--svg-stdin 最多只能指定一种 SVG 来源')
  }
  return out
}

async function readStdinText() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function resolveSvgInput(opts) {
  if (opts.svg !== null) return opts.svg
  if (opts.svgFile !== null) return fs.readFile(path.resolve(opts.svgFile), 'utf8')
  if (opts.svgStdin) return readStdinText()
  const existingPath = path.join(opts.targetDir, 'assets', 'icon.svg')
  return fs.readFile(existingPath, 'utf8')
}

async function main() {
  const opts = parseArgs(scriptArgs(process.argv))
  if (opts.help) {
    usage()
    return
  }
  const svgText = await resolveSvgInput(opts)
  const result = await syncV5AppIcons({
    appDir: opts.targetDir,
    svgText,
    dryRun: opts.dryRun,
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

await main().catch(error => {
  process.stderr.write(`[sync-app-icons] ${String(error?.message || error)}\n`)
  process.exitCode = 1
})
