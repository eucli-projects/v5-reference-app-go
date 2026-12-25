> 归属：[应用验证插件](../README.md)

# verify-desktop-silent

- **定位与禁区**：完整静默实机档桌面验收（零外部依赖原生 CDP），验证隐藏启动无可见桌面窗口、WebView2 用户数据目录隔离、`single-instance.json` 收口于隔离数据目录、`window.__TAURI_INTERNALS__` 真机环境与侧车就绪、零报错及退出后进程树与 CDP 端口清零；绝不改写源应用目录。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs [--app-dir <dir>] [--build-if-missing]`；详见 `--help`。
- **读写范围与产物落点**：将装配目录复制到 `.dev-tools/common/node-cdp/` 临时会话目录并通过 `--instance` / `--data-dir` 命令行参数静默拉起，报告 `verify-desktop-silent.report.json` 与截图落入会话证据目录，结束后核验残留进程为 0、CDP 端口关闭、哨兵主目录全空与源码工作区零改动。
- **构建与自测**：纯 Node ESM 无需编译；离线单测见 `verify-desktop-silent.test.mjs`，实机回归先装配 `pnpm run build:app:dev`（或正式 `package`）后执行 `go -C .dev-tools run ./cmd/run-actions --root .. atom-desktop-silent`。
