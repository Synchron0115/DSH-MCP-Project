# DSH-MCP Project

两个面向 [DeepSeek Harness](../../) 的本地 MCP 桥接插件，以及它们所包装的上游服务端源码快照：

| 插件 | 作用 | 上游 |
| --- | --- | --- |
| `bundles/anytype-mcp` | 把 Anytype 桌面端的本地知识库 API 接入 DSH | [anyproto/anytype-mcp](https://github.com/anyproto/anytype-mcp) v2.0.3（MIT） |
| `bundles/qqflow-mcp` | 把本机 QQ NT 聊天记录以只读方式接入 DSH | [ren-yc/qqflow-server](https://github.com/ren-yc/qqflow-server) v0.11.1（MIT） |

本项目只提供插件胶水、构建与审查材料；服务端能力与数据格式归上游作者所有。许可与归属见 [NOTICE](NOTICE)。

## 目录

```
bundles/anytype-mcp/   DSH 插件包（cordis.patch.yml、locale、docs、icon）
bundles/qqflow-mcp/    DSH 插件包 + launcher.ps1
docs/                  使用说明与安全审查报告
docs/evidence/         验证证据（含合成测试数据，不含真实密钥）
scripts/               探针与注册辅助脚本
vendor/anytype-mcp-2.0.3/      上游源码快照（排除 node_modules）
vendor/qqflow-server-0.11.1/   上游源码快照（排除 target），含本地适配补丁
```

## 使用前：替换占位符

仓库里不写死任何机器路径。安装插件前，把下列占位符替换成你本机的值（可以用 `sed`、VS Code 全局替换或手动改）：

| 占位符 | 含义 | 示例 |
| --- | --- | --- |
| `{{WORKSPACE}}` | 本仓库克隆后的绝对路径 | `D:/dsh-mcp-project` |
| `{{NODE}}` | 运行 DSH 的 Node 可执行文件 | `C:/Program Files/nodejs/node.exe` |
| `{{DSH_HOME}}` | DSH 的配置目录 | `%USERPROFILE%/.dsh` |

`bundles/qqflow-mcp/launcher.ps1` 已改为按脚本位置推导仓库根目录，只需要替换 `cordis.patch.yml` 中的路径即可；也可以直接设置环境变量 `QQFLOW_SERVER_EXE` 指向你构建出的服务端。

## 构建服务端

### Anytype MCP

上游提供已构建的单文件入口。用官方包或自行构建后，把 `bin/cli.mjs` 放到：

```
vendor/anytype-mcp-2.0.3/bin/cli.mjs
```

### qqflow-server

需要 Windows + MSVC + Strawberry Perl + NASM，按上游 `scripts/build.ps1` 构建：

```powershell
cd vendor/qqflow-server-0.11.1
powershell -File scripts/build.ps1 build --release --locked
```

产物默认在 `vendor/qqflow-server-0.11.1/target/release/qqflow-server.exe`，即 `launcher.ps1` 期望的位置。

## 安装插件

1. 把 `bundles/<name>` 复制到 DSH 的 profile，或用 DSH 的插件安装功能安装该目录。
2. 替换 `cordis.patch.yml` 里的 `{{WORKSPACE}}` / `{{NODE}}` / `{{DSH_HOME}}`。
3. 重启 DSH。
4. 确认工具前缀 `mcp__anytype__*`、`mcp__qqflow__*` 出现。

## 已知边界

- 两个插件都只读；qqflow-server 唯一的写动作是 `sync_now`。
- Anytype 需要桌面端正在运行；qqflow 需要本机 QQ NT 数据库和独立提取的库密钥。
- 聊天记录/知识库内容会进入模型上下文与会话日志，请自行评估敏感性。

## 许可

- 本项目胶水代码、脚本与文档：MIT，见 [LICENSE](LICENSE)。
- 上游源码：MIT，版权归原作者，原文保留在各 `vendor/*/LICENSE*`；修改与归属见 [NOTICE](NOTICE)。
