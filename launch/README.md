> 归属：[仓库总入口](../README.md)

# launch：启动配置与自隔离参数

让同一个 App 在一台机器上同时跑多份、互不干扰，无需外部租约服务。任何非默认启动覆写都会在桌面顶栏状态徽章与设置页「概览 / 数据」面板中清晰标明取值、来源与真实默认目录。

## 文件

- `launch.example.json`：示例，进 git。开分支时由 `eucli-cf` 替换占位并渲染为 `launch.local.json`。
- `launch.local.json`：本机生效文件，不进 git，也不进正式发版包。

## 参数化自隔离（优先级：`CLI > Env > launch.local.json > 默认值`）

### 桌面客户端（`v5-reference-app-go.exe`）

| 能力 | CLI 参数 | 环境变量 | `launch.local.json` 键 | 默认值 / 说明 |
| --- | --- | --- | --- | --- |
| 实例名 | `--instance <name>` | `V5_REFERENCE_APP_GO_INSTANCE` | `instance` | 无；指定后区分桌面标识与独立托盘 |
| 实例根目录 | `--data-dir <abs-path>` | `V5_REFERENCE_APP_GO_DATA_DIR` | `dataDir` | 程序本体所在目录（扁平便携布局，不按目录名跳级）；指定后 `data/`、`webview2/`、`window-bounds.json` 与 `single-instance.json` 全部收口在此目录内 |
| 侧车端口 | `--backend-port <port>` | `V5_REFERENCE_APP_GO_BACKEND_PORT` | `backendPort` | `0`（动态分配）；或 `1024-65535` |
| CDP 调试端口 | `--cdp-port <port>` | `V5_REFERENCE_APP_GO_CDP_PORT` | `cdpPort` | 无（仅开发配置或显式指定）；范围 `1024-65535` |

### Go 侧车（`v5-reference-app-go-backend.exe`）

| 能力 | CLI 参数 | 环境变量 | 默认值 / 说明 |
| --- | --- | --- | --- |
| 数据目录 | `-data-dir <path>` | `FW_APP_DATA_DIR` | 必填；持独占文件锁 `.v5-reference-app-go.lock`，双开冲突报 `V5_REFERENCE_APP_GO_DATA_DIR_IN_USE` |
| 会话令牌 | `-token <secret>` | `FW_APP_SESSION_TOKEN` | 必填；WebSocket 鉴权凭据 |
| 监听端口 | `-port <port>` | `FW_APP_PORT` | `0`（动态分配）；或 `1024-65535`，端口占用显式失败 |

### 前端开发服务

| 能力 | 环境变量 | `launch.local.json` 键 | 默认值 |
| --- | --- | --- | --- |
| 开发服务器端口 | `V5_REFERENCE_APP_GO_DEV_SERVER_PORT` | `devServerPort` | `1434` |
| Vite 预构建缓存目录 | `V5_REFERENCE_APP_GO_VITE_CACHE_DIR` | — | `node_modules/.vite` |

自动化隔离验收由纯 Go 底座 [verify-isolation](../.dev-tools/cmd/verify-isolation/README.md) 与真机应用隔离原子 [verify-app-isolation](../.dev-tools/general-verification-tools/verify-app-isolation/README.md) 双重守护。

<!-- edm-dep: launch/launch.example.json @ 15f1af3c57c9 -->
