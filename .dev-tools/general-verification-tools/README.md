> 归属：[开发工具](../README.md)

# general-verification-tools：长期验证原子

本目录存放 `v5-reference-app-go` 的长期验证工具，一个工具一个子目录。全部工具基于仓内零依赖底座 `.dev-tools/common/localinst/` 独立直调，并由仓根 `eucli-run.json` 的薄封装按动作名自由叠层：底层原子只做一件事，上层封装只做串行编排。

## 原子清单

| 原子 | 入口 | 职责 |
| --- | --- | --- |
| [`verify-static-lint`](verify-static-lint/README.md) | `node .dev-tools/general-verification-tools/verify-static-lint/run.mjs` | 统一静态检查：`tsc`、`eslint`、`golangci-lint`、`cargo clippy -- -D warnings`；`--rust-test` 复用零污染保护跑 Rust 单测 |
| [`verify-secret-scan`](verify-secret-scan/README.md) | `node .dev-tools/general-verification-tools/verify-secret-scan/run.mjs` | 静态密钥扫描：基于 `.gitleaks.toml` 扫描工作区、暂存区与全量提交历史并强制脱敏 |
| [`verify-doc-check`](verify-doc-check/README.md) | `node .dev-tools/general-verification-tools/verify-doc-check/run.mjs` | 静态文档体检：基于 `edm` 校验死链、野文档、根 `README.md` 一跳直达硬门禁（`depth-exceeded`）与全部 Git 依赖锚点 |
| [`verify-isolation`](verify-isolation/README.md) | `node .dev-tools/general-verification-tools/verify-isolation/run.mjs` | 完整隔离自检器：同机双实例并发不串扰、锁/端口冲突显式拒绝、参数覆盖优先级、哨兵主目录与源码树零污染及停机清零 |
| [`verify-ui-light`](verify-ui-light/README.md) | `node .dev-tools/general-verification-tools/verify-ui-light/run.mjs` | 轻量快检档界面验收：仓内自隔离会话 + 原生零依赖 CDP 验证示例设置保存、自绘组件、外观主题与刷新持久化 |
| [`verify-ui-property`](verify-ui-property/README.md) | `node .dev-tools/general-verification-tools/verify-ui-property/run.mjs` | 界面级随机属性探索：Mulberry32 确定性多步交互并逐步校验硬不变量，失败留证轨迹与复现命令 |
| [`verify-testdata`](verify-testdata/README.md) | `node .dev-tools/general-verification-tools/verify-testdata/run.mjs` | 测试数据生成器端到端验收：隔离会话内真实侧车 RPC 回读、冻结异常样本反证与 `clean` 安全回收 |
| [`verify-desktop-silent`](verify-desktop-silent/README.md) | `node .dev-tools/general-verification-tools/verify-desktop-silent/run.mjs` | 完整静默实机档：隐藏窗口拉起真实桌面副本与原生 WebView2 CDP，核验隔离、真机就绪与进程树清零 |

## `eucli-run` 封装入口

下列封装均通过 `node scripts/run-eucli-actions.mjs <动作名>` 直接驱动（与 GitHub Actions 云端 CI 共享同一入口），也可通过 `eucli-run` 调用：

| 封装 | 串行动作 | 用途 |
| --- | --- | --- |
| `verify-static` | `atom-static-lint` → `atom-secret-scan` → `atom-doc-check` → `atom-version-check` | 静态检查、密钥扫描、文档一跳门禁与版本一致性 |
| `verify-unit` | `atom-test-build` → `atom-test-unit` → `atom-test-go` → `atom-test-rust` → `atom-test-property` → `atom-test-secret-scan` → `atom-test-doc-check` → `atom-test-testdata` → `atom-test-localinst` → `atom-test-ci-route` → `atom-test-dev-preview` | 全部单测、属性测试与工具/文档体检/底座/路由/`dev-preview` 自测 |
| `verify-ui-fast` | `atom-ui-light` → `atom-ui-property` | 轻量界面验收后接随机属性探索 |
| `verify-instances` | `ci-route`（默认路由至云端 CI） | 默认接管/触发云端 CI 全量真机实例验收 |
| `verify-instances-local` | `atom-verify-isolation` → `atom-inst-testdata` → `verify-ui-fast` → `atom-desktop-silent` | 本机兜底与 Windows 云端 CI 实际执行的真机实例验收 |
| `verify-fast` | `verify-static` → `atom-test-property` → `atom-ui-light` | 静态检查、属性测试与轻量界面快检的快速闭环 |
| `verify-all` | `ci-route`（默认路由至云端 CI） | 默认接管/触发云端 CI 整仓全量验收 |
| `verify-all-local` | `verify-static` → `verify-unit` → `verify-instances-local` | 本机兜底的整仓全量闭环 |

<!-- edm-dep: eucli-run.json @ 5c4b2bed4bb7 -->
