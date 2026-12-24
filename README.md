# v5-reference-app-go

Fast Window v5 独立桌面应用纯白板模板（Tauri v2 壳 + React/Vite 前端 + Go sidecar 架构）。

**职责边界**
- 负责：提供不含具体业务的标准 v5 桌面壳、Go 侧车通路、多实例启动与构建目录隔离、静态治理门禁、分层测试与 `eucli-testdata` 通用测试基底，作为复制创建新 v5 应用的标准母版。
- 不负责：承载任何具体业务界面或业务 RPC，也不持有正式发版逻辑与远端凭据（由外部 `fw-release-protocol` 发布体系承担）。

## 场景速查（先用现成工具，不另起炉灶）

- **复制模板新建 v5 应用**：先对照 [模板复制与接入指南](docs/template-guide.md) 替换身份标识、端口与 RPC 前缀，直接复用隔离、主题、壁纸与门禁底座。
- **本地看桌面效果 / 联调**：用 [dev-preview](.dev-tools/dev-preview/README.md) 一键拉起隔离桌面实例（默认灌入 `custom-demo` 预设、自动分配 CDP 端口并支持静默启动），不散装起进程。
- **造测试数据**：优先用 [eucli-testdata](.dev-tools/eucli-testdata/README.md)，缺场景往生成器里补，不手拼假配置。
- **改动验收**：统一走 `eucli-run.json` 动作（轻检跑本机 `verify-static` / `verify-unit` / `verify-fast`，重型真机 `verify-instances` / `verify-all` 默认经 [ci-route](.dev-tools/ci-route/README.md) 走云端 CI）。

## 完整总目录

### 一、开发、模板接入与本机配置（[文档总索引](docs/README.md)）

| 章节 | 干嘛的 | 什么时候翻阅 |
| --- | --- | --- |
| [开发、构建与测试](docs/development.md) | 本地启动、Go sidecar / Tauri 构建、自隔离优先级、`eucli-run` 动作与云端 CI 协作流 | 初次接手、本地开发、跑验证或提 PR 时 |
| [模板复制与接入指南](docs/template-guide.md) | 复制本白板模板创建新 v5 App 时的必改项清单与保留标准机制 | 基于本母版新建独立 v5 桌面应用时 |
| [开发配置 (`dev/`)](dev/README.md) | 本机编译产物与发版包输出目录覆盖规则 | 需要把构建/打包输出改到自定义目录时 |
| [启动配置 (`launch/`)](launch/README.md) | 多实例自隔离参数（CLI / 环境变量 / `launch.local.json`）与端口覆盖规则 | 多分支并行调试或执行隔离实机验收时 |

### 二、本地预览、造数与共享底座（[开发工具区](.dev-tools/README.md)）

| 工具 | 干嘛的 | 什么时候翻阅 |
| --- | --- | --- |
| [dev-preview](.dev-tools/dev-preview/README.md) | 本地隔离桌面预览启动器：按预设灌数、分配 CDP 端口、支持静默启动与退出回收 | 一键拉起本地隔离桌面预览或联调时 |
| [eucli-testdata](.dev-tools/eucli-testdata/README.md) | 零依赖可重复测试数据生成器：基底、定向注入、冻结异常样本与安全回收 | 需要铺设隔离测试数据或扩展造数主题时 |
| [common (`localinst`)](.dev-tools/common/README.md) | 零依赖仓内自隔离与原生 CDP 共享底座（端口、哨兵主目录、工作区守卫与进程回收） | 维护或新增隔离验证与界面自动化原子时 |
| [ci-route](.dev-tools/ci-route/README.md) | 重型验证默认云端 CI 路由器（自动接管/触发云端，保留 `*-local` 本机兜底） | 理解或排查 `verify-all` / `verify-instances` 路由行为时 |

### 三、自动化验证工具（[长期验证原子](.dev-tools/general-verification-tools/README.md)）

| 验证原子 | 干嘛的 | 覆盖边界 |
| --- | --- | --- |
| [verify-static-lint](.dev-tools/general-verification-tools/verify-static-lint/README.md) | 三语言统一静态检查 | `tsc` / ESLint、Go `golangci-lint`、Rust `clippy` 与 `--rust-test` |
| [verify-secret-scan](.dev-tools/general-verification-tools/verify-secret-scan/README.md) | 静态密钥扫描 | 工作区、暂存区与全量历史 `gitleaks` 扫描 |
| [verify-doc-check](.dev-tools/general-verification-tools/verify-doc-check/README.md) | 静态文档体检 | 死链、野文档、根目录一跳直达硬门禁与锚点 `edm` 体检 |
| [verify-isolation](.dev-tools/general-verification-tools/verify-isolation/README.md) | 完整隔离自检器（真机） | 双侧车/双桌面并发隔离、目录锁冲突（`V5_REFERENCE_APP_GO_DATA_DIR_IN_USE`）、端口冲突与参数优先级 |
| [verify-testdata](.dev-tools/general-verification-tools/verify-testdata/README.md) | 测试数据端到端验收（真机） | `localinst` 隔离会话真实侧车 RPC 回读、冻结异常样本反证与 `clean` 安全回收 |
| [verify-ui-light](.dev-tools/general-verification-tools/verify-ui-light/README.md) | 轻量快检档界面验收（真机） | 隔离 Vite + 真实侧车 + 无头浏览器原生 CDP 设置保存、自绘组件/主题/壁纸与刷新持久化 |
| [verify-ui-property](.dev-tools/general-verification-tools/verify-ui-property/README.md) | 界面级随机属性探索（真机） | 确定性 Mulberry32 原生 CDP 多步壳级交互、硬不变量与零布局跳变校验 |
| [verify-desktop-silent](.dev-tools/general-verification-tools/verify-desktop-silent/README.md) | 完整静默实机档桌面验收（真机） | 真实 Tauri 桌面程序 + WebView2 原生 CDP、隐藏窗口与进程树清零 |

<!-- edm-dep: eucli-run.json @ 5c4b2bed4bb7 -->
