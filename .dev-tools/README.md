> 归属：[仓库总入口](../README.md)

# .dev-tools：开发工具与分支适配器

本目录存放仓库级长期开发工具与分支适配器配置，与产品源码分离。

## 导航

| 工具 / 配置 | 干嘛的 | 什么时候必读 |
| --- | --- | --- |
| `adapter.toml`（契约 4） | 声明 `eucli-cf` 开分支时由 `launch/launch.example.json` 渲染 `launch/launch.local.json` | 调整开分支自动生成规则时（详见 [launch/README.md](../launch/README.md)） |
| [测试数据生成器 (`eucli-testdata/`)](eucli-testdata/README.md) | 零依赖可重复测试数据生成器（基底、定向注入、冻结异常样本与安全回收） | 准备隔离测试数据、复现异常或扩展业务造数主题时 |
| [云端 CI 路由器 (`ci-route/`)](ci-route/README.md) | 把重型验证入口（`verify-all`、`verify-instances`）默认路由到 GitHub Actions 云端 CI 并保留 `*-local` 本机兜底 | 调整默认云端验证路由、防递归守卫或离线测试时 |
| [长期验证原子 (`general-verification-tools/`)](general-verification-tools/README.md) | 静态检查、密钥扫描、界面验收、测试数据端到端与静默实机验收原子 | 单独调用验证原子或扩展验收链路时 |

<!-- edm-dep: .dev-tools/adapter.toml @ 15f1af3c57c9 -->
