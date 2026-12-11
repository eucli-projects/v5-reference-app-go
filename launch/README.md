> 归属：[仓库总入口](../README.md)

# launch：启动配置

让同一个 App 在一台机器上同时跑多份、互不干扰。

## 文件

- `launch.example.json`：示例，进 git。开分支时由 `eucli-cf` 替换占位并渲染为 `launch.local.json`。
- `launch.local.json`：本机生效文件，不进 git，也不进正式发版包。
- `eucli-inst.toml`：轻量快检档的 `eucli-inst` 隔离托管清单（Go 侧车 + Vite 开发桥接）。
- `eucli-inst-desktop.toml`：完整静默实机档的 `eucli-inst` 隔离托管清单（隔离桌面副本 + WebView2 CDP）。

## 隔离托管清单

| 清单 | 命名端口 | 隔离子目录 | 模板变量 |
| --- | --- | --- | --- |
| `eucli-inst.toml` | `web` | `data`、`temp`、`logs`、`evidence` | `backend_exe`：最新 `v5-reference-app-go-backend.exe` 路径 |
| `eucli-inst-desktop.toml` | `cdp` | `data`、`temp`、`logs`、`user_data`、`evidence` | `app_dir`：包含 `v5-reference-app-go.exe` 的装配目录 |

两份清单均声明 `[protect] paths = ["data"]` 与 `git_clean = true`，执行托管验收前需保持工作树干净。对应原子见 [verify-ui-light](../.dev-tools/general-verification-tools/verify-ui-light/README.md) 与 [verify-desktop-silent](../.dev-tools/general-verification-tools/verify-desktop-silent/README.md)。

## 配置项

| 项 | 作用 | 不写时 |
| --- | --- | --- |
| `instance` | 实例名，追加到程序标识后区分单实例锁 | 用默认标识 |
| `dataDir` | 实例根目录（绝对路径），承载 `data` 与 `webview2` | 程序本体旁边 |
| `devServerPort` | 开发时前端开发服务器端口 | 1434 |

<!-- edm-dep: launch/launch.example.json @ 15f1af3c57c9 -->
