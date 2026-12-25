> 归属：[应用验证插件](../README.md)

# verify-app-isolation：真实侧车与桌面双开隔离自检器

基于仓内零依赖原生 CDP 会话底座 `.dev-tools/common/node-cdp/` 同机并发拉起多份真实 `v5-reference-app-go` 侧车与桌面实例，自动验证应用级自隔离、规则 4 非默认覆写可见性与零污染边界（与纯 Go 底座 `.dev-tools/cmd/verify-isolation` 互补）。

## 怎么跑

```powershell
node .dev-tools/general-verification-tools/verify-app-isolation/run.mjs
# 或通过仓根动作清单：
go -C .dev-tools run ./cmd/run-actions --root .. atom-app-isolation
```

可选参数：`--backend-exe <path>`、`--app-dir <dir>`、`--build-if-missing`、`--sidecar-only`、`-h/--help`。

## 校验的硬事实

1. **同机双实例并发隔离**：同时拉起双 Go 侧车与 Windows 真机双桌面实例，校验动态端口独立、数据目录独立、跨实例令牌返回 `401`、写操作零串扰、`single-instance.json` 与 `webview2/` 严格收口在各自 `--data-dir` 内且 0 可见窗口。
2. **规则 4 非默认覆写可见性**：断言覆写态下 `data_dir_status` 返回真实 `defaultDataDir`（不被覆写目录顶替）及覆写来源，`fw_launch_info` 返回非默认覆写明细，且顶栏渲染可点击状态徽章。
3. **数据目录锁冲突拒绝**：向运行中侧车的数据目录再启第二份实例，断言非零退出并输出 `V5_REFERENCE_APP_GO_DATA_DIR_IN_USE`。
4. **端口冲突显式拒绝**：向已占用端口启动侧车，断言非零退出且不输出 `ready` 帧。
5. **参数覆盖优先级与零污染**：验证 `CLI > Env > launch.local.json > 默认值`；停机后端口关闭、残留进程清零、哨兵主目录全空、源码工作区零污染。
