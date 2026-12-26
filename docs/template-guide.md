> 归属：[文档总索引](README.md)

# 模板复制与接入指南

本仓库是零具体业务的 Fast Window v5 纯白板模板（对外印记见根目录 `eucli-templates.json`）。基于本模板创建新 App 时，复制整仓后按清单替换身份标识即可直接承接完整工程底座、三语言治理门禁与三层云端发布流。

## 复制时必改项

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
- **三层自包含云端发布边界**：应用侧只维护 `fw-app.json`、`fw-app.build.json`、`build:app:package` 与纯手动触发的薄壳 `.github/workflows/release.yml`（调用 `eucli-projects/fast-window-release-workflows`），仓内不自建发布引擎，不持有远端凭据。
