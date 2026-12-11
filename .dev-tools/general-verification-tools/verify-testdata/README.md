> 归属：[长期验证原子](../README.md)

# verify-testdata

- **定位与禁区**：端到端验收 `eucli-testdata` 产物与真实 Go 侧车契约一致性（托管租约 RPC 回读）、冻结异常与未来版本样本反证（拒启且不覆写损坏字节）及 `clean` 安全回收守卫；绝不污染源码工作区。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-testdata/run.mjs`；参数见 `--help`。
- **读写范围与产物落点**：侧车临时编译与异常样本均位于系统临时目录并在 `finally` 清理，托管场景数据位于 `eucli-inst` 命名租约内并核验 `protectReport.clean`。
- **构建与自测**：纯 Node ESM 无需编译；运行 `node --test ".dev-tools/general-verification-tools/verify-testdata/**/*.test.mjs"` 做断言单测，运行本脚本做全链路验收。
