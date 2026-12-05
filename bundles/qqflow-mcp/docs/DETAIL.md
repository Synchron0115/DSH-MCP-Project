# QQ 聊天记录连接

把本机 **QQ NT** 的聊天记录以只读方式接入 DeepSeek Harness。桥接层是开源项目 [qqflow-server](https://github.com/ren-yc/qqflow-server)（MIT，Rust）的 `mcp` 子命令：它不直接读数据库，而是通过本机回环 HTTP 面取数，因此 MCP 进程本身**不持有数据库密钥**。

## 提供的工具

`serverName` 为 `qqflow`，模型侧工具名为 `mcp__qqflow__<tool>`：

| 工具 | 说明 |
| --- | --- |
| `list_sessions` | 列出会话（可选关键词） |
| `get_messages` | 取一个会话的消息（ChatLab 形状，时间升序） |
| `get_messages_raw` | 取一个会话的原生消息（含 `rawContent`、`isSend`、`localType`） |
| `search_messages` | 会话内关键词检索 |
| `get_contacts` | 联系人列表（备注/昵称/别名） |
| `get_media` | 按句柄给出媒体访问地址（不下发字节） |
| `group_members` | 群成员（名册与发言人并集） |
| `sync_now` | 唯一的写动作：推进同步水位并可能导出媒体 |

除 `sync_now` 外均为只读工具。单次输出有约 32 KB 预算，超出时返回 `truncated: true` 与可续拉的 `nextOffset`。

## 依赖与启动

- Windows + 已登录的 QQ NT 桌面端（默认数据在 `<文档>\Tencent Files\<QQ号>\nt_qq\nt_db\nt_msg.db`）。
- 一个**只绑定 127.0.0.1** 的 qqflow-server 实例（本插件自带的 `launcher.ps1` 会在需要时以隐藏窗口启动它）。
- API token 由服务端生成并存入 Windows 凭据管理器；MCP 进程从凭据库读取，配置里不出现 token。
- 数据库密钥由用户用独立工具提取，经 `POST /api/v1/accounts` 交给服务端；**本插件与 MCP 进程都不接触该密钥**。

## 使用前必须完成

MCP 只提供工具，不会自动注册 QQ 账号。首次使用需要：

1. 确认 `qqflow-server` 已在运行（`http://127.0.0.1:5032/health`）。
2. 用独立方式取得 16 字节数据库密钥（例如 QQBackup/qq-win-db-key，**本插件不提供也不执行密钥提取**）。
3. 通过 `POST /api/v1/accounts`（Bearer token 鉴权）注册 `{qq, key, db_path}`，并等待 `state == "ready"`。

**同一服务进程一次只能绑定一个 QQ 账号**（切号需先注销再注册）。未注册时工具调用返回 HTTP 503。

## 已知限制

- 命令输出会进入模型上下文——聊天记录内容会离开本机（工具说明与 `initialize.instructions` 均含此提示）。
- 模型不能通过 MCP 创建/轮换 QQ API Key，也不能注册账号。
- QQ 升级可能改变数据库布局；届时需更新服务端并重新注册账号。
- 安装后若 Harness 提示重启以加载本包（`restart-required`），需重启 DSH 后工具才会出现。
