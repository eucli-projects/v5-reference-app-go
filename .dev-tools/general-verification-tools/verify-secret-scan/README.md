> 归属：[长期验证原子](../README.md)

# verify-secret-scan

- **定位与禁区**：以仓根 `.gitleaks.toml` 驱动 `gitleaks` 扫描工作区、暂存区与全量 Git 提交历史，拦截真实密钥或凭据入库；扫描结果强制 `--redact` 脱敏，绝不输出明文。
- **核心调用方式**：`node .dev-tools/general-verification-tools/verify-secret-scan/run.mjs`（默认 `all` 模式）；可用 `--mode dir|staged|git` 或 `--gitleaks-bin <path>`，详见 `--help`。
- **读写范围与产物落点**：对仓库纯只读、无落盘产物；命中疑似密钥或缺少 `gitleaks` 时立即非零退出。
- **构建与自测**：纯 Node ESM 无需编译；运行 `node --test ".dev-tools/general-verification-tools/verify-secret-scan/**/*.test.mjs"`（含陷阱凭据真实负向反证）。
