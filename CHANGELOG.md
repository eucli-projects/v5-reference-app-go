# Changelog

本仓库遵循三段式语义化版本规范（`MAJOR.MINOR.PATCH`），每次发版同步打对应 `vX.Y.Z` Git 标签并在本文件记录面向下游应用模板的变更摘要。

## [0.6.1] - 2026-12-31

- 优化 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml` 的 `actions/setup-go` 配置：由精确读取 `go-version-file: .dev-tools/go.mod` 改为向上兼容范围 `go-version: '^1.24.0'`，在云端构建机直接命中预装 Go 工具链，省去每次现场下载解压耗时。
- 在 `src-tauri/Cargo.toml` 启用 `[profile.release.build-override] opt-level = 2`，加速 Tauri 编译期内嵌前端资源的 Brotli 压缩，显著缩短桌面发版耗时。

## [0.6.0] - 2026-12-29

- 新增一键模板初始化与 SVG 全套桌面图标生成工具链（零额外第三方依赖，内置于 `scripts/` 并同步登记至 `package.json` 与 `eucli-run.json`）：
  - `scripts/init-from-template.mjs`（`pnpm run apps:init` / `eucli-run init-from-template`）：一键改写全仓身份标识、开发端口、RPC/CSS/环境变量前缀、双 Go 模块名、`eucli-templates.json` 上游印记与统一初始版本，并强制要求传入新应用 SVG 代码（`--svg` / `--svg-file` / `--svg-stdin`），自动写入 `assets/icon.svg` 并光栅化生成全套 6 份 Tauri 桌面图标；内置残余模板标识自检、防误覆写守卫与 `--dry-run` 零写盘预演。
  - `scripts/sync-app-icons.mjs`（`pnpm run apps:icons` / `eucli-run sync-icons`）：基于仓内原生 CDP 浏览器光栅化与纯 Node 缓冲区 PNG-in-ICO / Apple ICNS 编码器，供模板与下游应用随时从 SVG 单源重新生成全套 6 份桌面图标。
- 补齐 `scripts/tests/v5-app-icons.test.mjs` 与 `scripts/tests/v5-template-init.test.mjs` 完整单测与真实模板副本端到端测试（覆盖真实无头浏览器图标生成与改名后双 Go 模块编译单测），并同步更新根 `README.md` 与 `docs/template-guide.md` 说明入口。

## [0.5.0] - 2026-12-26

- 对齐上游 `eucli-test-base@0.8.0` 并将本模板仓统一版本推进至 `0.5.0`（全仓 6 处版本清单同步更新）。
- 将原先内嵌在 `verify-test-system` 中的两类技术栈有界静态检查拆离为两颗平级「通用基线 + 高信息量模板提示」独立原子并接入 `verify-static`：
  - `verify-lint-baseline`（`atom-verify-lint-baseline`）：递归扫描全仓 Rust（`src-tauri/Cargo.toml`）、TypeScript（`tsconfig.json` / `eslint.config.mjs`）与 Python（`pyproject.toml`）严格 Lint 配置基线（`LINT-09/10/11`），通过后输出多栈与子模块扩展核查方向；
  - `verify-timeout-baseline`（`atom-verify-timeout-baseline`）：移除根 `tsconfig.json` 门闩，全仓扫描非测试 Go 与 JS/TS（含 `.dev-tools/**/*.mjs`）源码中的一刀切硬编码超时字面量（`AP-01`），通过后输出跨语言超时与活性管理核查方向。
- 同步 `common/toolutil` 跨原子共享源码扫描与路径解析原语，`verify-test-system` 回归纯技术栈无关元自检（完整保留本仓 `src-tauri/binaries` 侧车产出目录豁免）；同步更新根 `README.md`、`.dev-tools/README.md`、`.dev-tools/common/README.md`、`.dev-tools/general-verification-tools/README.md` 与专题文档索引。

## [0.4.0] - 2026-12-26

- 对齐上游 `eucli-test-base@0.7.0` 并将本模板仓统一版本推进至 `0.4.0`（全仓 6 处版本清单同步更新）。
- 升级 `common/toolutil/placeholder.go`（新增占位编号 `Checklist` 与 `BaselineNoticeSpec` / `PrintBaselineNotice` 通用基线模板提示原语），同步引入跨清单版本一致性与单一事实源通用基线验证原子 `verify-ssot`（注册为 `atom-verify-ssot` 并接入 `verify-static`，自动校验 `eucli-templates.json`、`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/tauri.conf.dev.json` 与 `src-tauri/Cargo.toml` 5 份清单版本一致性，通过后输出五类单一事实源按仓核查方向）。
- 为 `verify-build-cache`、`verify-path-centralization`、`verify-visual-tokens` 三颗占位入口补充 3 项结构化核查清单；同步更新根 `README.md`、`.dev-tools/README.md`、`.dev-tools/common/README.md` 与专题文档索引。

## [0.3.0] - 2026-12-26

- 对齐上游 `eucli-test-base@0.6.0` 并将本模板仓统一版本推进至 `0.3.0`（全仓版本清单同步更新）。
- 同步引入两颗去硬编码可运行占位入口：`verify-path-centralization`（路径与文件名函数化归口，注册为 `atom-verify-path-centralization`）与 `verify-visual-tokens`（视觉色号与间距设计令牌化，注册为 `atom-verify-visual-tokens`；本仓 `src/theme/theme.test.ts` 已守护零硬编码色值，但 `src/styles/*.css` 尚未收敛固定间距令牌，故完整保留本占位供下游应用继续落位），统一接入 `verify-placeholders` 与 `verify-instances-local` 并补齐根 `README.md` 与 `.dev-tools/README.md` 一跳索引。

## [0.2.0] - 2026-12-26

- 对齐上游 `eucli-test-base@0.5.0` 纯标准库 Go 治理与验证底座，并将本模板仓版本推进至 `0.2.0`（全仓 6 处版本清单同步更新）。
- 升级 `verify-test-system` 元自检：接入跨语言单文件行数上限门禁 `SIZE-01`（生产代码 `<= 1000` 行 / 测试代码 `<= 1500` 行）、反模式门禁 `AP-01`（拦截硬编码一刀切超时字面量）、多栈 Lint 配置门禁 `LINT-09/10/11`、工作流并发与分支触发门禁 `CI-01/02` 及仓根 `tools/`/`plugins/` 同级隔离 `ISO-02`。
- 升级 `common/toolutil`（`PlaceholderSpec` / `RunPlaceholder`）、`common/localinst`（基线回归比对与 Unix 进程组 `SIGKILL` 清扫）、`common/actionrunner`（可复用 `RunShell`）及 `verify-repro-build`（支持 `--build-cmd` 通用归档逐项比对）；新增性能基准原子 `verify-benchmark`（`atom-verify-benchmark`）及 7 颗按仓定制可运行占位入口（通过 `verify-placeholders` 接入 `verify-instances-local`，已实装的前端治理不设重复占位）。
- 按高内聚职责将原 1656 行单体 `src/styles.css` 拆分为 `src/styles/{base,settings-controls,theme-editor,wallpaper-modal,overlays-widgets}.css` 并通过 `src/styles.css` 顺序聚合导入（生产构建 CSS 产物逐字节不变），同步将 `src/theme/theme.test.ts` 零硬编码色值棘轮升级为递归扫描 `src/` 下全部 CSS 文件；修复 3 处原生 CDP 验证插件中满足 `AP-01` 约束的探活超时预算常量。

## [0.1.2] - 2026-12-25

- 接入 `eucli-repo-base@0.1.0` 与 `eucli-test-base@0.1.0` 模板三段式版本印记体系（新增 `eucli-templates.json`、`CHANGELOG.md` 并将 `eucli-templates.json` `self.version` 纳入仓内版本一致性校验）。
- 将 `.dev-tools/` 通用治理与验证底座升级对齐至纯标准库零依赖 Go 底座（`v5-reference-app-go-devtools`，含 `run-actions`、`ci-route`、`eucli-testdata`、`verify-doc-check`、`verify-secret-scan`、`verify-static-lint`、`verify-test-system`、`verify-isolation`、`verify-testdata`、`verify-repro-build`），并完整保留原生 CDP 界面验收、静默桌面实机验收与 `dev-preview` 本地隔离预览能力。
- 收紧三语言静态 Lint 基线：Go（`backend-go` 与 `.dev-tools` 均补齐 v2 14 项规则 + `depguard` + `forbidigo`）、Rust（`Cargo.toml` `[lints.clippy]` 真正激活 `cognitive_complexity`、`dbg_macro`、`todo`、`unimplemented`、`disallowed_methods`）、TypeScript（`eslint.config.mjs` 关闭 `allowEmptyCatch`、启用复杂度上限与类型感知异步 Promise 检查）。
- 修复《唯一正式本体与可配置调试范式》规则 4：覆写态下返回真实 `defaultDataDir` 及当前生效的全部非默认覆写明细与来源，在前端顶栏与设置页清晰展示非默认覆写项（默认启动保持简洁无噪音）。
- 接入三层自包含云端发布薄壳 `.github/workflows/release.yml`（纯手动 `workflow_dispatch`，调用 `eucli-projects/fast-window-release-workflows/.github/workflows/release-fw-app.yml@main`），清理退役的旧协议引用，补齐 `.gitattributes` Windows 脚本 CRLF 锁定规则与根 `README.md` 一跳直达总目录。
