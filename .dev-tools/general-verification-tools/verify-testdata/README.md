> 归属：[长期验证原子](../README.md)

# verify-testdata

- **定位与禁区**：端到端验收 `eucli-testdata` 产物与真实 Go 侧车契约一致性（隔离会话内真实侧车 RPC 回读）、冻结异常与未来版本样本反证（拒启且不覆写损坏字节）及 `clean` 安全回收守卫；绝不污染源码工作区。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-testdata/run.mjs`；参数见 `--help`。
- **读写范围与产物落点**：侧车临时编译、异常样本与隔离运行目录均位于 `.dev-tools/common/localinst/` 创建的系统临时会话目录并在 `finally` 清理，结束后核验端口关闭、哨兵主目录全空与源码工作区零改动。
- **构建与自测**：纯 Node ESM 无需编译；运行 `node --test ".dev-tools/general-verification-tools/verify-testdata/**/*.test.mjs"` 做断言单测，运行本脚本做全链路验收。
