> 归属：[应用验证插件](../README.md)

# verify-ui-property

- **定位与禁区**：以确定性 Mulberry32 伪随机序列驱动无头浏览器（零外部依赖原生 CDP）执行多步壳级交互（切换页面与标签、调整滑块、保存示例设置、缩放视口、刷新回读），逐步校验硬不变量；绝不污染源码仓。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-ui-property/run.mjs [--seed <int>] [--steps <1..500>] [--backend-exe <path>]`；详见 `--help`。
- **读写范围与产物落点**：由仓内 `.dev-tools/common/node-cdp/` 临时会话托管，报告 `verify-ui-property.report.json` 与终态/故障截图落入会话证据目录；失败时保留证据目录并输出完整轨迹与可直接复现命令，通过后核验端口关闭、哨兵主目录全空与源码工作区零改动。
- **构建与自测**：纯 Node ESM 无需编译；离线单测见 `verify-ui-property.test.mjs`，实机回归通过 `go -C .dev-tools run ./cmd/run-actions --root .. atom-ui-property` 验证。
