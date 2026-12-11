> 归属：[长期验证原子](../README.md)

# verify-desktop-silent

- **定位与禁区**：完整静默实机档桌面验收，验证隐藏启动无可见桌面窗口、WebView2 用户数据目录隔离、`window.__TAURI_INTERNALS__` 真机环境与侧车就绪、零报错及退出后进程树与 CDP 端口清零；绝不改写源应用目录。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs [--app-dir <dir>] [--build-if-missing]`；详见 `--help`。
- **读写范围与产物落点**：将装配目录复制到 `eucli-inst` 租约临时目录并注入隔离 `launch.local.json`，报告 `verify-desktop-silent.report.json` 与截图落入租约证据目录，结束后核验残留进程为 0、CDP 关闭与 `protect: clean`。
- **构建与自测**：纯 Node ESM 无需编译；先装配 `pnpm run build:app:dev` 后执行 `eucli-run run v5-reference-app-go atom-desktop-silent`。
