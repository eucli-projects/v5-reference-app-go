> 归属：[长期验证原子](../README.md)

# verify-ui-light

- **定位与禁区**：轻量快检档无头浏览器端到端验收，验证开发桥接端点、Go 侧车就绪、设置保存与刷新持久化回环及零控制台/未捕获异常；绝不写入源码仓或真实业务数据目录。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-ui-light/run.mjs`（可选 `--backend-exe <path>` 复用已编译侧车）；详见 `--help`。
- **读写范围与产物落点**：侧车临时编译到系统临时目录并清理，运行数据与报告/截图（`verify-ui-light.report.json`、`ui-light-verified.png`）全部落在 `eucli-inst` 租约证据目录，结束后硬核验 `protect: clean` 与租约回收。
- **构建与自测**：纯 Node ESM 无需编译；通过 `eucli-run run v5-reference-app-go atom-ui-light` 验证。
