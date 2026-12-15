> 归属：[文档总索引](README.md)

# 模板复制与接入指南

本仓库是零具体业务的 Fast Window v5 纯白板模板。基于本模板创建新 App 时，复制整仓后按清单替换身份标识即可直接承接完整工程底座与测试体系。

## 复制时必改项

| 项 | 模板当前值 | 新 App 替换方向 |
| --- | --- | --- |
| 应用 ID 与包名 | `v5-reference-app-go` / `@fast-window/app-v5-reference-app-go` | 替换为 `<app-id>` 与 `@fast-window/app-<app-id>` |
| 桌面标识（release / dev） | `com.fastwindow.v5referenceappgo` / `.dev` | 替换为 `com.fastwindow.<app>` 与 `.dev` |
| 入口与侧车名 | `v5-reference-app-go.exe` / `v5-reference-app-go-backend` | 替换为 `<app-id>.exe` / `<app-id>-backend` |
| 设置文件与 RPC 前缀 | `v5-reference-app-go-settings.json` / `reference.*` | 替换为 `<app-id>-settings.json` 与业务 RPC 前缀 |
| 端口与环境变量前缀 | Vite `1434` / CDP `10050` / `V5_REFERENCE_APP_GO_*` | 替换为未占用端口与新应用前缀 |
| 应用声明与图标 | `fw-app.json`、`assets/icon.svg`、`src-tauri/icons/` | 替换为新应用名称、命令与图标资源 |

## 保留不变的标准机制

- **双模与单实例壳（含自身窗口记忆）**：FW 宿主控制服务（动态端口 + 随机 token）、按 `desktop_identifier` 隔离的单实例锁、standalone 托盘与统一 shutdown 顺序；外壳在 `<instance_root>/window-bounds.json` 自动原子持久化最近有效窗口位置/尺寸与最大化状态（含防离屏与最小尺寸裁剪），启动时外部 FastWindow `--fw-x/y/width/height` 优先，未传参则自动恢复本地记忆。
- **配置与目录隔离**：`launch/launch.local.json` 控制多实例与数据目录，`dev/dev.local.json` 控制编译与打包输出路径，正式包永不含本地配置。
- **集中式多预设颜色系统**：全部主题预设集中定义于 `src/theme/presets.ts`（单一预设源，默认采用「玫瑰晨雾 `rose-pine-dawn`」，内置 17 套浅/深色预设，增改预设仅需维护该文件），经 `src/theme/derive.ts` 自动派生完整 `--reference-*` 语义色并保证 WCAG 对比度，由 `<ThemeStyle />` 同步注入 `:root`；`src/styles.css` 严禁硬编码 `#hex`/`rgba()` 色值（由 `src/theme/theme.test.ts` 棘轮守护），设置页「主题配色」支持实时切换、自定义副本保存与 JSON 导入/导出。
- **多预设可调视角壁纸系统**：参考 `eucli-studio` 体系，前端由 `src/wallpaper/` 提供内置与本地上传多预设壁纸、独立记忆每张壁纸的拖拽平移与滚轮/按钮缩放取景（三段式固定头尾 `WallpaperViewEditorDialog`，确保任何窗口高度下保存按钮均可见）以及与当前主题画布色自动融合的背景白纱/顶栏透明度与磨砂度调节；Go 侧车 `backend-go/wallpaper.go` 负责将本地壁纸原子落盘至 `<dataDir>/wallpapers/` 并通过 `reference.wallpaper.*` RPC 读写删除。
- **统一悬浮反馈与零跳变 UI 规范**：全局统一经 `src/feedback/`（`ToastProvider` / `useToast()` / `AppFeedback`）在中下方悬浮渲染操作成功、临时提示、错误告警、后台连接故障与进度更新；依托 `useSyncExternalStore` 与纯 CSS 关键帧 `onAnimationEnd` 自动消失（悬停暂停、不抢焦点、零 `useEffect`、零原生定时器），禁止在页面或表单插入内联错误/提示占位块，并由 `verify-ui-light` 与 `verify-ui-property` 硬断言反馈期间 0px 布局跳变。
- **全局隐形轨道悬浮滚动条与带轨数值滑动条**：仅内容区滚动条默认隐藏原生轨道并禁用 `scrollbar-gutter: stable`（释放 0px 轨道宽/高），由 `src/scrollbar/`（启动期 `installOverlayScrollbar()` + 根部 `OverlayScrollbarViewport`）自动为任意普通 `overflow: auto / scroll` 容器渲染竖/横双轴纯色悬浮滑块（默认跟随主题色 `--reference-scrollbar-thumb: var(--reference-accent)`，不侵入业务 DOM、零 `useEffect`、零原生定时器）；特殊区域可按需使用同源 `<ScrollArea />` 或通过 `data-scrollbar="native" | "none"` 豁免。全部数值调节统一使用 `src/components/RangeSlider.tsx`（带凹槽底轨、主题色进度填充与可拖动游标）。
- **治理门禁与测试基底**：`eslint.config.mjs`（禁业务 `useEffect`/原生定时器、Tauri 导入隔离）+ 源码棘轮单测、`golangci-lint`、`clippy.toml`、`.gitleaks.toml`、`eucli-testdata` 与 `general-verification-tools` 六类验证原子；新增业务后只需在既有基底上叠加业务测试与造数主题。
- **发布边界**：应用侧只维护 `fw-app.json`、`fw-app.build.json` 与 `build:app:package` 成品产出，不持有发布脚本与远端凭据。
