> 归属：[仓库总入口](../README.md)

# dev：开发配置

给构建脚本看的本机开发选项。想改编译产物放哪、发版包放哪，改这里。

## 文件

- `dev.example.json`：示例，进 git。想看有哪些项、怎么写，看这个。
- `dev.local.json`：真正生效的那份，不进 git，也不会被打进程序产物或发版包。手工复制示例改名即可；没有这份文件时，所有命令的行为和仓库默认完全一样。

路径可以写绝对路径，也可以写相对路径（相对仓库根目录）。

## 配置项

全部配置项都在 `outputs` 这一组下面：

| 项 | 作用 | 不写时 |
| --- | --- | --- |
| `outputs.rustTargetDir` | Rust 编译目录，Rust 与 Tauri 的编译产物都落在这里 | `src-tauri/target` |
| `outputs.packageOutDir` | 发版包（ZIP）输出目录 | `.tmp/dist-v5-apps` |
| `outputs.packageStageDir` | 正式发版扁平暂存目录，只影响正式发版，开发装配目录不动 | `dist-app/v5-windows` |

## 错误行为

非法 JSON、未知配置项或空字符串路径均立即报错，绝不静默忽略或回退默认位置。

<!-- edm-dep: dev/dev.example.json @ 15f1af3c57c9 -->
