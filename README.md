# v5-reference-app-go

Fast Window v5 独立桌面应用纯白板模板（Tauri v2 壳 + React/Vite 前端 + Go sidecar 架构），全面对齐 `eucli-repo-base@0.1.0` 与 `eucli-test-base@0.8.0` 开发治理底座。

**职责边界**
- 负责：提供不含具体业务的标准 v5 桌面壳、Go 侧车通路、多实例启动与非默认覆写可见性、构建目录隔离、三语言静态治理门禁、纯标准库 Go 测试底座与原生 CDP 桌面实机验收插件，作为复制创建新 v5 应用的标准母版。
- 不负责：承载任何具体业务界面或业务 RPC，也不在仓内自建发版引擎或持有远端凭据（云端发布经薄壳 `.github/workflows/release.yml` 委托给 `eucli-projects/fast-window-release-workflows` 与 `eucli-projects/release-workflows` 三层发布体系）。

## 场景速查（先用现成工具，不另起炉灶）

- **一键复制改名并生成全套应用图标**：复制本仓后直接运行 **`scripts/init-from-template.mjs`**（`pnpm run apps:init` / `eucli-run init-from-template`），传入新应用 ID、显示名称、开发端口及**新图标 SVG 代码**（`--svg` / `--svg-file` / `--svg-stdin`），一步完成全仓身份标识、端口、RPC/CSS/环境变量前缀、双 Go 模块名、`eucli-templates.json` 上游印记改写，并自动写入 `assets/icon.svg` 与光栅化生成全套 6 份 Tauri 桌面图标（`.png` / `.ico` / `.icns`）；后续单独换图标可用 **`scripts/sync-app-icons.mjs`**（`pnpm run apps:icons`）。详见 [模板复制与接入指南](docs/template-guide.md)。
- **本地看桌面效果 / 联调**：用 [dev-preview](.dev-tools/dev-preview/README.md) 一键拉起隔离桌面实例（默认灌入 `custom-demo` 预设、自动分配 CDP 端口并支持静默启动），不散装起进程。
- **造测试数据**：优先用 [eucli-testdata](.dev-tools/cmd/eucli-testdata/README.md)，缺场景往生成器里补，不手拼假配置。
- **改动验收**：统一经 [run-actions](.dev-tools/cmd/run-actions/README.md) 驱动 `eucli-run.json` 动作（轻检跑本机 `verify-static` / `verify-unit` / `verify-fast`，重型真机 `verify-instances` / `verify-all` 默认经 [ci-route](.dev-tools/cmd/ci-route/README.md) 走云端 CI）。

## 完整总目录

### 一、开发、模板接入、版本与本机配置（[文档总索引](docs/README.md)）

| 章节 | 干嘛的 | 什么时候翻阅 |
| --- | --- | --- |
| [开发、构建与测试](docs/development.md) | 本地启动、Go sidecar / Tauri 构建、自隔离优先级与非默认覆写可见性、`eucli-run` 动作、CI 与三层云端发布流 | 初次接手、本地开发、跑验证、提 PR 或触发云端发布时 |
| [模板复制与接入指南](docs/template-guide.md) | **一键初始化与 SVG 图标生成工具**（`scripts/init-from-template.mjs`、`scripts/sync-app-icons.mjs`）用法、必改项清单与保留标准机制 | 基于本母版新建独立 v5 桌面应用或替换全套桌面图标时 |
| [版本变更记录](CHANGELOG.md) | 按三段式语义化版本记录本模板仓与上游基建对齐的历次变更摘要 | 核对模板版本与差量同步下游仓库时 |
| [开发配置 (`dev/`)](dev/README.md) | 本机编译产物与发版包输出目录覆盖规则 | 需要把构建/打包输出改到自定义目录时 |
| [启动配置 (`launch/`)](launch/README.md) | 多实例自隔离参数（CLI / 环境变量 / `launch.local.json`）与端口覆盖规则 | 多分支并行调试或执行隔离实机验收时 |

### 二、纯 Go 治理底座与本地预览工具（[开发工具总索引](.dev-tools/README.md)）

| 工具 / 模块 | 干嘛的 | 什么时候翻阅 |
| --- | --- | --- |
| [共享支撑底座 (`common/`)](.dev-tools/common/README.md) | 纯标准库 Go 公共底座（`toolutil`/`localinst`/`testdatagen`/`ciroute`/`actionrunner`/`preview`）与原生 CDP 支撑（`node-cdp/`） | 维护或新增验证原子、造数主题与原生 CDP 自动化脚本时 |
| [跨平台动作执行器 (`run-actions`)](.dev-tools/cmd/run-actions/README.md) | 读取 `eucli-run.json` 顺序编排薄封装动作，防循环调用并透传退出码 | 本地或云端 CI 触发组合验证动作时 |
| [云端 CI 路由器 (`ci-route`)](.dev-tools/cmd/ci-route/README.md) | 重型验证默认云端 CI 路由器（自动接管/触发云端，保留 `*-local` 本机兜底） | 理解或排查 `verify-all` / `verify-instances` 路由行为时 |
| [测试数据生成器 (`eucli-testdata`)](.dev-tools/cmd/eucli-testdata/README.md) | 纯标准库 Go 确定性测试数据生成器：基底、定向注入、压力批次、冻结异常样本与安全回收 | 铺设隔离测试数据或扩展造数主题时 |
| [本地隔离预览启动器 (`dev-preview`)](.dev-tools/dev-preview/README.md) | 本地隔离桌面预览启动器：按预设灌数、分配 CDP 端口、支持静默启动与退出回收 | 一键拉起本地隔离桌面预览或联调时 |

### 三、基础底座验证原子（`eucli-test-base@0.8.0` 纯标准库 Go）

| 验证原子 | 干嘛的 | 覆盖边界 |
| --- | --- | --- |
| [verify-static-lint](.dev-tools/cmd/verify-static-lint/README.md) | Go 静态门禁原子 | `.dev-tools` 与 `backend-go` 的 `gofmt`、`go build`、`go vet`、`golangci-lint`（14 项 v2 基线 + `depguard` + `forbidigo`） |
| [verify-secret-scan](.dev-tools/cmd/verify-secret-scan/README.md) | 静态密钥扫描原子 | 工作区、暂存区与全量历史 `gitleaks` 脱敏扫描及运行时陷阱负向反证 |
| [verify-doc-check](.dev-tools/cmd/verify-doc-check/README.md) | 静态文档体检原子 | `edm` 严格模式死链、野文档、根 `README.md` 一跳硬门禁与双项负向反证 |
| [verify-ssot](.dev-tools/cmd/verify-ssot/README.md) | 单一事实源通用基线与定制引导原子 | 自动校验现存 5 份根清单版本一致性（拦截畸形清单与漂移）并输出五类单一事实源按仓核查方向（支持 `--json`） |
| [verify-lint-baseline](.dev-tools/cmd/verify-lint-baseline/README.md) | 多栈严格 Lint 配置基线与定制引导原子 | 递归校验全仓 Rust（`src-tauri/Cargo.toml`）、TypeScript（`tsconfig.json`/`eslint.config.mjs`）与 Python（`pyproject.toml`）严格 Lint 基线（`LINT-09/10/11`）并输出定制清单 |
| [verify-timeout-baseline](.dev-tools/cmd/verify-timeout-baseline/README.md) | 防硬编码超时反模式基线与定制引导原子 | 无 `tsconfig.json` 前置地全仓扫描非测试 Go 与 JS/TS（含 `.mjs`）裸写硬编码超时字面量（`AP-01`）并输出定制清单 |
| [verify-test-system](.dev-tools/cmd/verify-test-system/README.md) | 测试体系合规元自检原子 | 全量技术栈无关硬规范（导入与 `tools/`/`plugins/` 同级隔离 `ISO-02`、单文件行数上限 `SIZE-01`、模板印记 `TPL-01`、工作流 `CI-01/02`、`.golangci.yml`/密钥/Git/文档树与确定性约束） |
| [verify-isolation](.dev-tools/cmd/verify-isolation/README.md) | 底座自隔离与进程树自检原子 | 并发隔离、目录锁与端口冲突拒绝、参数优先级、孙进程树清零与工作区零污染 |
| [verify-testdata](.dev-tools/cmd/verify-testdata/README.md) | 造数契约自检原子 | 确定性字节指纹、`--append` 防重保旧、受保护路径守卫与 `clean` 安全回收 |
| [verify-repro-build](.dev-tools/cmd/verify-repro-build/README.md) | 可复现构建验收原子 | 默认核验 `backend-go` 侧车双独立缓存 SHA-256 逐字节一致，支持 `--build-cmd` 通用归档逐项差异定位 |
| [verify-benchmark](.dev-tools/cmd/verify-benchmark/README.md) | 性能基准与基线回归原子 | 预热 + 多轮采样中位数/P95 绝对耗时阈值与基线 JSON 回归退化双重门禁 |

### 四、按仓定制可运行占位入口（`verify-placeholders`）

下列入口由 `eucli-test-base@0.8.0` 承接并接入 `verify-instances-local`，默认运行打印适用条件与补全/删除指引（前端治理及状态刷新已由下文应用验证插件实装，不设重复占位；色号去硬编码已由 `src/theme/theme.test.ts` 守护，间距设计令牌化仍由 `verify-visual-tokens` 提示下游补齐）：

| 占位入口 | 对应主题 | 什么时候翻阅 |
| --- | --- | --- |
| [verify-functional](.dev-tools/cmd/verify-functional/README.md) | 功能正确性验证 | 下游业务应用落地核心契约、异常分支与回归测试时 |
| [verify-service-auth](.dev-tools/cmd/verify-service-auth/README.md) | 服务启动与鉴权访问隔离 | 应用扩展常驻服务端/本地 HTTP/IPC 鉴权验收时 |
| [verify-data-migration](.dev-tools/cmd/verify-data-migration/README.md) | 数据迁移与故障恢复安全 | 应用引入多步存储演进与备份回滚验收时 |
| [verify-extension-install](.dev-tools/cmd/verify-extension-install/README.md) | 扩展安装、更新与破包拦截 | 应用新增动态插件/扩展宿主能力时 |
| [verify-subprocess-safety](.dev-tools/cmd/verify-subprocess-safety/README.md) | 子进程限流与进程树安全终止 | 业务代码派生外部子进程需验截断限流与防洪时 |
| [verify-security-policy](.dev-tools/cmd/verify-security-policy/README.md) | 安全策略判定验证 | 业务包含命令安全分析、路径守卫或权限过滤引擎时 |
| [verify-build-cache](.dev-tools/cmd/verify-build-cache/README.md) | 云端构建缓存配置与同仓互通 | 核对日常 CI 与发版流跨栈构建缓存复用与隔离时 |
| [verify-path-centralization](.dev-tools/cmd/verify-path-centralization/README.md) | 路径与文件名函数化归口（去硬拼接） | 收敛配置、数据、缓存、日志等路径与文件名入口函数并补齐门禁时 |
| [verify-visual-tokens](.dev-tools/cmd/verify-visual-tokens/README.md) | 视觉色号与间距设计令牌化（去硬编码） | 在已有零硬编码色值棘轮之上进一步将样式间距收敛为设计令牌并补齐门禁时 |

### 五、应用栈与原生 CDP 桌面实机插件原子（[应用验证插件](.dev-tools/general-verification-tools/README.md)）

| 验证原子 | 干嘛的 | 覆盖边界 |
| --- | --- | --- |
| [verify-app-lint](.dev-tools/general-verification-tools/verify-app-lint/README.md) | 前端与 Rust 静态检查插槽 | `tsc`、类型感知 ESLint（禁空 `catch`/复杂度/异步 Promise）、Rust `clippy`（激活 `[lints.clippy]`）与 `--rust-test` |
| [verify-app-isolation](.dev-tools/general-verification-tools/verify-app-isolation/README.md) | 真实侧车与桌面双开隔离自检 | 双侧车/双桌面并发隔离、锁冲突（`V5_REFERENCE_APP_GO_DATA_DIR_IN_USE`）、非默认覆写可见性（规则 4）与参数优先级 |
| [verify-app-testdata](.dev-tools/general-verification-tools/verify-app-testdata/README.md) | 真实侧车造数端到端验收 | 隔离会话真实侧车 WebSocket RPC 回读、冻结异常样本反证与安全回收 |
| [verify-ui-light](.dev-tools/general-verification-tools/verify-ui-light/README.md) | 轻量快检档界面验收（真机） | 隔离 Vite + 真实侧车 + 无头浏览器原生 CDP 设置保存、自绘组件/主题/壁纸与刷新持久化 |
| [verify-ui-property](.dev-tools/general-verification-tools/verify-ui-property/README.md) | 界面级随机属性探索（真机） | 确定性 Mulberry32 原生 CDP 多步壳级交互、硬不变量与零布局跳变校验 |
| [verify-desktop-silent](.dev-tools/general-verification-tools/verify-desktop-silent/README.md) | 完整静默实机档桌面验收（真机） | 真实 Tauri 桌面程序 + WebView2 原生 CDP、隐藏窗口与进程树清零 |
