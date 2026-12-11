> 归属：[开发工具](../README.md)

# eucli-testdata：测试数据生成器

- **定位与禁区**：在仓库外隔离目录生成确定性、可核验的 `v5-reference-app-go` 数据集；零第三方依赖，严禁向源码仓、当前工作目录或普通业务目录写盘或删盘。
- **核心调用方式**：
  ```powershell
  node .dev-tools/eucli-testdata/cli.mjs list --json
  node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\v5-ref-demo" --preset custom-demo --json
  node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\v5-ref-demo" --append --topics custom-inject --custom-json '{"message":"hi"}' --json
  node .dev-tools/eucli-testdata/cli.mjs generate --out "$env:TEMP\v5-ref-corrupt" --topics corrupt-and-legacy --json
  node .dev-tools/eucli-testdata/cli.mjs clean --out "$env:TEMP\v5-ref-demo" --json
  ```
  完整参数见 `node .dev-tools/eucli-testdata/cli.mjs --help`。
- **读写范围与产物落点**：仅读写 `--out` 指定的仓外安全目录并维护 `.testdata-manifest.json`；动态从 `backend-go/main.go` 解析数据契约版本，参数错误返回退出码 `2`，运行错误返回 `1` 并回滚本次新建目录。
- **构建与自测**：纯 Node ESM 无需编译；运行 `node --test ".dev-tools/eucli-testdata/tests/**/*.test.mjs"` 自测，端到端真机回归见 [verify-testdata](../general-verification-tools/verify-testdata/README.md)。
