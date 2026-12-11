> 归属：[长期验证原子](../README.md)

# verify-static-lint

- **定位与禁区**：串行执行 TypeScript 类型检查、ESLint 治理规则、Go `golangci-lint` 与 Rust `cargo clippy --all-targets -- -D warnings`；绝不修改源码，也禁止自动修复后静默放行。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-static-lint/run.mjs`（默认四合一静态门禁）；加 `--rust-test` 执行带零污染保护的 `cargo test`；参数见 `--help`。
- **读写范围与产物落点**：Rust 检查前自动快照 `src-tauri/gen/schemas/*.json` 并在 `finally` 还原，按需创建并清理最小占位文件；默认 `target` 路径过长时自动改道至系统临时目录；任一阶段失败立即返回非零退出码。
- **构建与自测**：纯 Node ESM 无需编译；通过 `eucli-run run v5-reference-app-go atom-static-lint` 验证。
