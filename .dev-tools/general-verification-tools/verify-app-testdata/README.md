> 归属：[应用验证插件](../README.md)

# verify-app-testdata

- **定位与禁区**：端到端验收纯 Go `eucli-testdata` 产物与真实 Go 侧车契约一致性（隔离会话内真实侧车 WebSocket RPC 回读）、冻结异常与未来版本样本反证（拒启且不覆写损坏字节）及 `clean` 安全回收守卫（与纯 Go 底座 `.dev-tools/cmd/verify-testdata` 互补）；绝不污染源码工作区。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-app-testdata/run.mjs`（或 `go -C .dev-tools run ./cmd/run-actions --root .. atom-app-testdata`）；参数见 `--help`。
- **读写范围与产物落点**：侧车与 `eucli-testdata` 临时编译产物、异常样本与隔离运行目录均位于 `.dev-tools/common/node-cdp/` 创建的系统临时会话目录并在 `finally` 清理，结束后核验端口关闭、哨兵主目录全空与源码工作区零改动。
- **构建与自测**：纯 Node ESM 无需编译；离线单测见 `run.test.mjs`，端到端真机回归直接运行 `run.mjs`。
