> 归属：[文档总索引](README.md)

# 模板复制与接入指南

本仓库是零具体业务的 Fast Window v5 纯白板模板（对外印记见根目录 `eucli-templates.json`）。基于本模板创建新 App 时，复制整仓后**优先直接使用仓内自带的一键初始化与图标生成工具**，即可一步替换全仓身份标识并由传入的 SVG 代码自动生成全套桌面图标，无需手工逐文件搜改。

## 一键初始化与 SVG 图标生成工具（推荐）

仓库内置两枚零额外依赖的 Node 自动化脚本（同时登记在 `package.json` 与 `eucli-run.json`）：

- **`scripts/init-from-template.mjs`**（`pnpm run apps:init` / `eucli-run init-from-template`）：一键将刚复制的模板副本改写为新应用，并强制要求传入新应用图标 SVG 代码以同步生成全套桌面图标（内置防重复覆写守卫，拒绝在已初始化的下游仓重复执行）。
- **`scripts/sync-app-icons.mjs`**（`pnpm run apps:icons` / `eucli-run sync-icons`）：独立图标同步工具；下游应用日后随时可传入新 SVG（或省略参数直接读取当前 `assets/icon.svg`），一键重新生成 `src-tauri/icons/` 下全部 6 份桌面图标（`32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.png`、`icon.ico`、`icon.icns`）。

### 使用示例

```bash
# 1. 先用 --dry-run 预演将改写的文件清单与图标输出（不修改磁盘）
node scripts/init-from-template.mjs \
  --id my-tool \
  --name "My Tool" \
  --description "我的桌面工具" \
  --vite-port 1450 \
  --cdp-port 10075 \
  --svg '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect x="6" y="6" width="52" height="52" rx="14" fill="#D498AD"/></svg>' \
  --dry-run

# 2. 确认无误后去掉 --dry-run 正式执行（也可用 --svg-file <path> 或 --svg-stdin 传入 SVG）
node scripts/init-from-template.mjs \
  --id my-tool \
  --name "My Tool" \
  --description "我的桌面工具" \
  --vite-port 1450 \
  --cdp-port 10075 \
  --svg-file ./my-icon.svg

# 3. 后续在下游应用内单独更换图标（传入新 SVG 或省略参数按现有 assets/icon.svg 重建）
node scripts/sync-app-icons.mjs --svg-file ./new-icon.svg
```

### 一键脚本参数说明

| 参数 | 必填 | 默认派生规则 / 说明 |
| --- | --- | --- |
| `--id <kebab-id>` | 是 | 新应用 ID（小写短横线，如 `my-tool`），不可沿用模板名 |
| `--name <displayName>` | 是 | 应用显示名称，写入 `fw-app.json`、窗口标题与 `index.html` |
| `--vite-port <port>` | 是 | 前端 Vite 开发端口（`1024..65535`，不得与 CDP 端口冲突） |
| `--cdp-port <port>` | 是 | WebView2 CDP 开发调试端口（`1024..65535`） |
| `--svg` / `--svg-file` / `--svg-stdin` | 是（三选一） | 新应用图标 SVG 代码（拒绝 `<script>` / 内联事件 / `javascript:` / `<foreignObject>`），自动写入 `assets/icon.svg` 并通过无头 Chromium/Edge 光栅化生成全部 6 份桌面图标 |
| `--description <text>` | 否 | 默认 `<name>（Fast Window v5 桌面应用）` |
| `--identifier <revDns>` | 否 | 默认 `com.fastwindow.<compactId>`（开发配置自动附加 `.dev`） |
| `--env-prefix <UPPER>` | 否 | 默认 `<APP_ID_UPPER_SNAKE>`，同步替换全部环境变量与锁冲突错误码 |
| `--rpc-prefix <prefix>` | 否 | 默认 `<compactId>`，同步替换前后端与 `verify-app-testdata` 的 RPC 前缀 |
| `--css-prefix <kebab>` | 否 | 默认 `<id>`，同步替换全部主题 CSS 自定义属性前缀 |
| `--dev-endpoint <route>` | 否 | 默认 `/__<snakeId>_dev_endpoint` |
| `--version <x.y.z>` | 否 | 默认 `0.1.0`，同步五处版本清单并校验一致 |
| `--target-dir <dir>` | 否 | 默认当前仓库根目录；支持指向仓外复制目录执行 |
| `--dry-run` | 否 | 仅校验参数与预览改写清单，零写盘 |

## 复制时自动处理的必改项（手工核对清单）

| 项 | 模板当前值 | 新 App 替换方向 |
| --- | --- | --- |
| 应用 ID 与包名 | `v5-reference-app-go` / `@fast-window/app-v5-reference-app-go` | 替换为 `<app-id>` 与 `@fast-window/app-<app-id>` |
| 模板版本印记 (`eucli-templates.json`) | 含 `self` 字段与 `templates` 上游版本 | 移除 `self`，在 `templates` 中记录 `"v5-reference-app-go": "<当前版本>"` 及上游底座版本 |
| 桌面标识（release / dev） | `com.fastwindow.v5referenceappgo` / `.dev` | 替换为 `com.fastwindow.<app>` 与 `.dev` |
| 入口与侧车名 | `v5-reference-app-go.exe` / `v5-reference-app-go-backend` | 替换为 `<app-id>.exe` / `<app-id>-backend` |
| 开发工具 Go 模块名 | `.dev-tools/go.mod` 中 `v5-reference-app-go-devtools` | 替换为 `<app-id>-devtools`（同步 `.dev-tools/.golangci.yml` 与导入路径） |
| 设置文件与 RPC 前缀 | `v5-reference-app-go-settings.json` / `reference.*` | 替换为 `<app-id>-settings.json` 与业务 RPC 前缀 |
| 端口与环境变量前缀 | Vite `1434` / CDP `10050` / `V5_REFERENCE_APP_GO_*` | 替换为未占用端口与新应用前缀 |
| 应用声明与图标 | `fw-app.json`、`assets/icon.svg`、`src-tauri/icons/` | 替换为新应用名称、命令与图标资源 |

## 保留不变的标准机制

- **双模与单实例壳（含自身窗口记忆与非默认覆写可见性）**：FW 宿主控制服务（动态端口 + 随机 token）、按 `desktop_identifier` 隔离的单实例锁、standalone 托盘与统一 shutdown 顺序；外壳在 `<instance_root>/window-bounds.json` 自动原子持久化窗口边界；存在任意非默认覆写（`--instance` / `--data-dir` / `--backend-port` / `--cdp-port` 等）时，顶栏与设置页清晰展示覆写值、来源与真实默认目录。
- **配置与目录隔离**：`launch/launch.local.json` 控制多实例与数据目录，`dev/dev.local.json` 控制编译与打包输出路径，正式包永不含本地配置。
- **集中式多预设颜色系统**：全部主题预设集中定义于 `src/theme/presets.ts`（默认「玫瑰晨雾 `rose-pine-dawn`」，内置 17 套浅/深色预设），经 `src/theme/derive.ts` 自动派生完整 `--reference-*` 语义色并保证 WCAG 对比度；`src/styles.css` 及 `src/styles/*.css` 严禁硬编码 `#hex`/`rgba()` 色值（由 `src/theme/theme.test.ts` 棘轮守护）。
- **多预设可调视角壁纸系统**：前端由 `src/wallpaper/` 提供内置与本地上传多预设壁纸、独立视角记忆与背景/顶栏融合调节；Go 侧车 `backend-go/wallpaper.go` 负责将本地壁纸原子落盘至 `<dataDir>/wallpapers/` 并通过 `reference.wallpaper.*` RPC 读写删除。
- **统一悬浮反馈与零跳变 UI 规范**：全局统一经 `src/feedback/` 在中下方悬浮渲染提示、错误与进度（零 `useEffect`、零原生定时器、零布局跳变），并由 `verify-ui-light` 与 `verify-ui-property` 硬断言校验。
- **全局隐形轨道悬浮滚动条与带轨数值滑动条**：内容区滚动条默认释放 0px 原生轨道并由 `src/scrollbar/` 自动附着纯色悬浮滑块；数值调节统一使用 `src/components/RangeSlider.tsx`。
- **纯 Go 治理底座与三语言静态门禁**：`.dev-tools/` 采用 `eucli-test-base@0.8.0` 纯标准库 Go 底座（含 `verify-ssot`、`verify-lint-baseline`、`verify-timeout-baseline`、`verify-test-system`、`verify-repro-build`、`verify-benchmark`、`verify-doc-check`、`verify-secret-scan`、`verify-static-lint`、`eucli-testdata`、`run-actions`、`ci-route` 及按仓定制可运行占位入口），并在 `general-verification-tools/` 挂载前端/Rust 静态检查插槽与原生 CDP 桌面实机验收插件。
- **扁平自包含便携包与三层云端发布边界**：桌面壳默认实例根目录恒为程序本体所在目录（绝不按 `package/` 跳级），`build:app` / `build:app:dev` 扁平落入对应 `stageDir` 并通过逐文件覆盖保留已有用户 `data/` 与 `webview2/`；应用侧维护 `fw-app.json`（默认拒绝打包顶层保留目录 `data` / `webview2` / `package`，确需打包时仅通过通用字段 `reservedNameExemptions: [{ name, reason }]` 显式声明）、`fw-app.build.json`、`build:app:package` 与纯手动触发的薄壳 `.github/workflows/release.yml`（调用 `eucli-projects/fast-window-release-workflows`），仓内不自建发布引擎，不持有远端凭据。
