> 归属：[文档总索引](README.md)

# 开发、构建与测试

本应用采用 Tauri v2（Rust）+ React/Vite（pnpm）+ Go sidecar 架构，开发与治理底座对齐 `eucli-repo-base@0.1.0` 与 `eucli-test-base@0.8.0`。完整脚本清单以 `package.json` 为准，应用声明以 `fw-app.json` 为准，模板版本印记以 `eucli-templates.json` 为准。

如需自定义输出目录或多实例并行调试，先看 [dev/README.md](../dev/README.md) 与 [launch/README.md](../launch/README.md)。

## 常用开发与构建入口

```powershell
pnpm run tauri:dev           # 开发启动（前端端口按环境变量或 launch/launch.local.json 对齐）
pnpm run build:backend       # 编译 Go sidecar
pnpm run build:ui            # backend + vite + resources
pnpm run build:app:dev       # 装配开发态扁平便携目录（dist-app/v5-windows-dev，逐文件覆盖保用户数据）
pnpm run build:app           # 装配正式态扁平便携目录（dist-app/v5-windows，逐文件覆盖保用户数据）
pnpm run apps:version:check  # 校验 package / tauri / Cargo / eucli-templates.json 版本一致性
```

## 自隔离运行、参数优先级与非默认覆写可见性

桌面壳与 Go 侧车均支持零改代码参数化自隔离，优先级严格遵循 `CLI > Env > launch.local.json > 默认值`（详细参数表见 [launch/README.md](../launch/README.md)）：

- 桌面壳默认采用扁平自包含便携包布局：默认实例根目录恒为程序本体所在目录，默认数据目录恒为其下的 `data/`，绝不按目录名跳级；支持 `--instance`、`--data-dir`、`--backend-port`、`--cdp-port` 及对应 `V5_REFERENCE_APP_GO_*` 环境变量；隔离模式下 `data/`、`webview2/`、`window-bounds.json` 与 `single-instance.json` 全部收口在 `--data-dir` 内，绝不越界写入用户主目录。
- **非默认覆写一眼可见**：`data_dir_status` 始终返回真实默认数据目录与启动覆写来源，`fw_launch_info` 返回全部当前生效的非默认覆写明细；存在任意非默认覆写时，前端顶栏显示可点击状态徽章、设置页「概览」与「数据」面板显著列出覆写值与来源（正常默认启动时保持简洁无噪音）。
- Go 侧车支持 `-data-dir`、`-token`、`-port`（`0` 为动态分配）及对应 `FW_APP_*` 环境变量，并持有数据目录独占文件锁，并发冲突显式拒绝。

## 自动化验证

本地与云端共享同一套基于仓根 `eucli-run.json` 的动作清单，统一由纯标准库 Go 动作执行器 `go -C .dev-tools run ./cmd/run-actions --root .. <动作名>`（或 `eucli-run`）驱动：

| 命令 | 用途 |
| --- | --- |
| `go -C .dev-tools run ./cmd/run-actions --root .. --list` | 查看全部可用动作名 |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-static` | 静态门禁：Go Lint（`.dev-tools` + `backend-go`）+ 前端/Rust Lint + 密钥扫描 + 文档一跳门禁 + 三颗通用基线原子（`verify-ssot`/`verify-lint-baseline`/`verify-timeout-baseline`）+ 测试体系元自检（含 `SIZE-01`/`CI-01/02`/`ISO-02`/`TPL-01`）+ 版本一致性 |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-unit` | 全量单测与属性测试（Go 底座、Go 侧车、Rust、构建脚本、前端单测/契约棘轮/属性测试与原生 CDP 插件自测） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-fast` | 本机快速闭环：`verify-static` → `verify-unit` |
| `go -C .dev-tools run ./cmd/run-actions --root .. dev-preview` | 一键拉起本地隔离桌面预览实例（自动灌数与分配 CDP 端口） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-ui-fast` | 轻量界面验收 + 界面随机属性探索（原生 CDP） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-instances` | 默认路由到云端 CI 执行全量真机实例与可复现构建验收（未提交/未推送时拦截并提示） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-instances-local` | 本机兜底：底座隔离/造数 + `backend-go` 可复现构建 + 性能基准 + 按仓定制占位提示 + 真实侧车/桌面隔离 + 侧车造数 RPC + 界面快检/属性探索 + 静默桌面实机 |
| `go -C .dev-tools run ./cmd/run-actions --root .. package` | 正式编译并装配 Windows 商店基础成品包（zip） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-all` | 默认路由到云端 CI 执行整仓全量验收（复用已有结果或按 30 秒间隔接管） |
| `go -C .dev-tools run ./cmd/run-actions --root .. verify-all-local` | 本机兜底：整仓全量验收（`verify-static` → `verify-unit` → `verify-instances-local`） |
| `go -C .dev-tools run ./cmd/run-actions --root .. testdata-list` | 查看测试数据生成器预设与主题清单 |
| `go -C .dev-tools run ./cmd/run-actions --root .. ci-status` | 查看最近 5 次云端 CI 运行状态（`gh run list --limit 5`） |
| `go -C .dev-tools run ./cmd/run-actions --root .. ci-watch` | 按 30 秒间隔盯控云端 CI 运行直至结束（`gh run watch --interval 30 --exit-status`） |

## Windows 云端 CI 与三层云端发布流

- **云端验证（[`.github/workflows/ci.yml`](../.github/workflows/ci.yml)）**：在 GitHub Actions `windows-latest` 上薄壳调用 `go -C .dev-tools run ./cmd/run-actions --root ..`，依次执行 `verify-static` → `verify-unit` → `package` → `verify-instances-local`（纯 `**/*.md` 变更经 `paths-ignore` 跳过重型 CI，由独立薄壳 [`.github/workflows/doc-check.yml`](../.github/workflows/doc-check.yml) 调用 `reusable-doc-check.yml` 秒级门禁）。
- **三层自包含云端发布（[`.github/workflows/release.yml`](../.github/workflows/release.yml)）**：仅接受手动 `workflow_dispatch`（默认 `dry_run: true` 预演，严禁绑定 `push`/`tags`）。`build` 作业在 `windows-latest` 校验版本并产出原始应用 ZIP 制品 `fw-app-raw`，`publish` 作业经 `workflow_call` 调用 Layer-2 领域工作流 `eucli-projects/fast-window-release-workflows/.github/workflows/release-fw-app.yml@main`（其内部拼装 Layer-1 通用原语 `eucli-projects/release-workflows`），完成商店包封装、离线验收、GitHub Release 发布与中央索引原子更新。

推荐日常协作流程：

```powershell
# 1. 从最新 main 开独立开发分支（main 保持干净，不直接提交）
git switch main
git pull --ff-only
git switch -c feat/your-feature

# 2. 本地验证通过后推分支，自动触发云端 Doc Check 与 Windows CI
git push -u origin feat/your-feature
go -C .dev-tools run ./cmd/run-actions --root .. ci-status
go -C .dev-tools run ./cmd/run-actions --root .. ci-watch

# 3. 确认云端全绿后发起 PR，经审批后合入 main 并删除分支
gh pr create --base main --head feat/your-feature
```
