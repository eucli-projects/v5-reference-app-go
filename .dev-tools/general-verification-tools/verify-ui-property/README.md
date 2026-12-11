> 归属：[长期验证原子](../README.md)

# verify-ui-property

- **定位与禁区**：以确定性 Mulberry32 伪随机序列驱动无头浏览器执行多步壳级交互（切换页面与标签、调整滑块、保存示例设置、缩放视口、刷新回读），逐步校验硬不变量；绝不污染源码仓。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-ui-property/run.mjs [--seed <int>] [--steps <1..500>] [--backend-exe <path>]`；详见 `--help`。
- **读写范围与产物落点**：由 `eucli-inst` 租约托管，报告 `verify-ui-property.report.json` 与终态/故障截图落入租约证据目录；失败时输出完整轨迹与可直接复现命令，结束后核验 `protect: clean` 与租约回收。
- **构建与自测**：纯 Node ESM 无需编译；通过 `eucli-run run v5-reference-app-go atom-ui-property` 验证。
