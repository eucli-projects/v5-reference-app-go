# Changelog

本仓库遵循三段式语义化版本规范（`MAJOR.MINOR.PATCH`），每次发版同步打对应 `vX.Y.Z` Git 标签并在本文件记录面向下游应用模板的变更摘要。

## [0.1.2] - 2026-12-25

- 接入 `eucli-repo-base@0.1.0` 与 `eucli-test-base@0.1.0` 模板三段式版本印记体系（新增 `eucli-templates.json`、`CHANGELOG.md` 并将 `eucli-templates.json` `self.version` 纳入仓内版本一致性校验）。
- 将 `.dev-tools/` 通用治理与验证底座升级对齐至纯标准库零依赖 Go 底座（`v5-reference-app-go-devtools`，含 `run-actions`、`ci-route`、`eucli-testdata`、`verify-doc-check`、`verify-secret-scan`、`verify-static-lint`、`verify-test-system`、`verify-isolation`、`verify-testdata`、`verify-repro-build`），并完整保留原生 CDP 界面验收、静默桌面实机验收与 `dev-preview` 本地隔离预览能力。
- 收紧三语言静态 Lint 基线：Go（`backend-go` 与 `.dev-tools` 均补齐 v2 14 项规则 + `depguard` + `forbidigo`）、Rust（`Cargo.toml` `[lints.clippy]` 真正激活 `cognitive_complexity`、`dbg_macro`、`todo`、`unimplemented`、`disallowed_methods`）、TypeScript（`eslint.config.mjs` 关闭 `allowEmptyCatch`、启用复杂度上限与类型感知异步 Promise 检查）。
- 修复《唯一正式本体与可配置调试范式》规则 4：覆写态下返回真实 `defaultDataDir` 及当前生效的全部非默认覆写明细与来源，在前端顶栏与设置页清晰展示非默认覆写项（默认启动保持简洁无噪音）。
- 接入三层自包含云端发布薄壳 `.github/workflows/release.yml`（纯手动 `workflow_dispatch`，调用 `eucli-projects/fast-window-release-workflows/.github/workflows/release-fw-app.yml@main`），清理退役的旧协议引用，补齐 `.gitattributes` Windows 脚本 CRLF 锁定规则与根 `README.md` 一跳直达总目录。
