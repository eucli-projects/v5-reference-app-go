#!/usr/bin/env node
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { scriptArgs } from './lib/v5-cli-args.mjs'
import { defaultRepoRoot, initFromV5Template } from './lib/v5-template-init.mjs'

function usage() {
  process.stdout.write(
    [
      '用法：node scripts/init-from-template.mjs [必填项] [可选项]',
      '',
      '一键将复制后的 v5-reference-app-go 模板初始化为新应用：同步改写全仓身份标识、端口、',
      'RPC/CSS/环境变量前缀、双 Go 模块名、eucli-templates.json 上游模板印记与统一版本号，',
      '并依据传入的 SVG 代码自动写入 assets/icon.svg 及生成全套 6 份 Tauri 桌面图标。',
      '',
      '必填项：',
      '  --id <kebab-id>         新应用 ID（小写短横线，如 agent-deck）',
      '  --name <displayName>    新应用显示名称（如 "Agent Deck"）',
      '  --vite-port <port>      前端 Vite 开发端口（1024..65535，不可与 CDP 端口相同）',
      '  --cdp-port <port>       WebView2 CDP 开发调试端口（1024..65535）',
      '  --svg <svgCode>         新应用图标 SVG 代码字符串（三选一：--svg / --svg-file / --svg-stdin）',
      '  --svg-file <path>       从指定 .svg 文件读取新应用图标代码',
      '  --svg-stdin             从标准输入读取新应用图标 SVG 代码',
      '',
      '可选项（缺省均由 --id / --name 自动派生）：',
      '  --description <text>    应用简介（写入 fw-app.json）',
      '  --identifier <revDns>   Tauri 桌面标识（默认 com.fastwindow.<compactId>）',
      '  --env-prefix <UPPER>    环境变量前缀（默认 <APP_ID_UPPER_SNAKE>）',
      '  --rpc-prefix <prefix>   Go 侧车 RPC 前缀（默认 <compactId>）',
      '  --css-prefix <kebab>    CSS 主题变量前缀（默认 <id>）',
      '  --dev-endpoint <route>  开发桥接路由（默认 /__<snakeId>_dev_endpoint）',
      '  --version <x.y.z>       初始版本号（默认 0.1.0）',
      '  --target-dir <dir>      目标模板副本目录（默认当前仓库根目录）',
      '  --dry-run               仅校验参数并预览改动清单，不修改磁盘文件',
      '  -h, --help              显示本帮助',
      '',
    ].join('\n'),
  )
}

const VALUE_FLAGS = Object.freeze({
  '--id': 'id',
  '--name': 'name',
  '--description': 'description',
  '--identifier': 'identifier',
  '--env-prefix': 'envPrefix',
  '--rpc-prefix': 'rpcPrefix',
  '--css-prefix': 'cssPrefix',
  '--dev-endpoint': 'devEndpoint',
  '--vite-port': 'vitePort',
  '--cdp-port': 'cdpPort',
  '--version': 'version',
  '--svg': 'svg',
  '--svg-file': 'svgFile',
  '--target-dir': 'targetDir',
})

function parseArgs(argv) {
  const out = {
    svgStdin: false,
    dryRun: false,
    help: false,
    targetDir: defaultRepoRoot,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      out.help = true
      continue
    }
    if (arg === '--dry-run') {
      out.dryRun = true
      continue
    }
    if (arg === '--svg-stdin') {
      out.svgStdin = true
      continue
    }
    const field = VALUE_FLAGS[arg]
    if (field) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`参数 ${arg} 缺少取值`)
      }
      out[field] = value
      i += 1
      continue
    }
    throw new Error(`未知参数：${arg}；使用 --help 查看用法`)
  }
  const svgSources = Number(out.svg !== undefined) + Number(out.svgFile !== undefined) + Number(out.svgStdin)
  if (svgSources > 1) {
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

async function main() {
  const opts = parseArgs(scriptArgs(process.argv))
  if (opts.help) {
    usage()
    return
  }

  let svg = opts.svg
  if (opts.svgFile !== undefined) {
    svg = await fs.readFile(path.resolve(opts.svgFile), 'utf8')
  } else if (opts.svgStdin) {
    svg = await readStdinText()
  }

  const result = await initFromV5Template({
    targetDir: opts.targetDir,
    dryRun: opts.dryRun,
    config: {
      id: opts.id,
      name: opts.name,
      description: opts.description,
      identifier: opts.identifier,
      envPrefix: opts.envPrefix,
      rpcPrefix: opts.rpcPrefix,
      cssPrefix: opts.cssPrefix,
      devEndpoint: opts.devEndpoint,
      vitePort: opts.vitePort,
      cdpPort: opts.cdpPort,
      version: opts.version,
      svg,
    },
  })
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}

await main().catch(error => {
  process.stderr.write(`[init-from-template] ${String(error?.message || error)}\n`)
  process.exitCode = 1
})
