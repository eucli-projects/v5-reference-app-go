> 归属：[开发工具](../README.md)

# general-verification-tools：长期验证原子

本目录存放 `v5-reference-app-go` 的长期验证工具，一个工具一个子目录。全部工具可独立直调，并由仓根 `eucli-run.json` 的薄封装按动作名自由叠层：底层原子只做一件事，上层封装只做串行编排。

## 原子清单

| 原子 | 入口 | 职责 |
| --- | --- | --- |
| [`verify-static-lint`](verify-static-lint/README.md) | `node .dev-tools/general-verification-tools/verify-static-lint/run.mjs` | 统一静态检查：`tsc`、`eslint`、`golangci-lint`、`cargo clippy -- -D warnings`；`--rust-test` 复用零污染保护跑 Rust 单测 |
| [`verify-secret-scan`](verify-secret-scan/README.md) | `node .dev-tools/general-verification-tools/verify-secret-scan/run.mjs` | 静态密钥扫描：基于 `.gitleaks.toml` 扫描工作区、暂存区与全量提交历史并强制脱敏 |
| [`verify-ui-light`](verify-ui-light/README.md) | `node .dev-tools/general-verification-tools/verify-ui-light/run.mjs` | 轻量快检档界面验收：`eucli-inst` 租约内无头 `playwright-cli` 验证示例设置保存与刷新持久化 |
| [`verify-ui-property`](verify-ui-property/README.md) | `node .dev-tools/general-verification-tools/verify-ui-property/run.mjs` | 界面级随机属性探索：Mulberry32 确定性多步交互并逐步校验硬不变量，失败留证轨迹与复现命令 |
| [`verify-testdata`](verify-testdata/README.md) | `node .dev-tools/general-verification-tools/verify-testdata/run.mjs` | 测试数据生成器端到端验收：租约内真实侧车 RPC 回读、冻结异常样本反证与 `clean` 安全回收 |
| [`verify-desktop-silent`](verify-desktop-silent/README.md) | `node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs` | 完整静默实机档：租约内隐藏窗口拉起真实桌面副本与 WebView2 CDP，核验隔离、真机就绪与进程树清零 |

## `eucli-run` 封装入口

下列封装均通过 `node scripts/run-eucli-actions.mjs <动作名>` 直接驱动（与 GitHub Actions 云端 CI 共享同一入口），也可通过 `eucli-run` 调用：

| 封装 | 串行动作 | 用途 |
| --- | --- | --- |
| `verify-static` | `atom-static-lint` → `atom-secret-scan` → `atom-version-check` | 静态检查、密钥扫描与版本一致性 |
| `verify-unit` | `atom-test-build` → `atom-test-unit` → `atom-test-go` → `atom-test-rust` → `atom-test-property` → `atom-test-secret-scan` → `atom-test-testdata` | 全部单测、属性测试、密钥扫描单测与测试数据单测 |
| `verify-ui-fast` | `atom-ui-light` → `atom-ui-property` | 轻量界面验收后接随机属性探索 |
| `verify-fast` | `verify-static` → `atom-test-property` → `atom-ui-light` | 静态检查、属性测试与轻量界面快检的快速闭环 |
| `verify-all` | `verify-static` → `verify-unit` → `verify-ui-fast` → `atom-inst-testdata` → `atom-desktop-silent` | 顶层全量闭环 |

<!-- edm-dep: eucli-run.json @ bab314049c08 -->
