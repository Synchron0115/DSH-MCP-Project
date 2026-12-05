# QQ 聊天记录 MCP 桥接：使用说明

> 2026-12-05 · qqflow-server v0.11.1（MIT，本地构建）· DSH profile `desktop` · `serverName=qqflow`
>
> 当前状态：**已构建、已安装并激活，真实账号已注册。** DSH 重启后 `include:qqflow-mcp` 已加载，8 个 `mcp__qqflow__*` 工具可用；真实账号（本机主 QQ）已索引 178,847 条消息，经 DSH 工具 `list_sessions` 已返回真实会话。合成 SQLCipher 测试库（56 条消息、11 个会话）仍保留用于回归测试。数据库密钥只在本机 `%USERPROFILE%\.qqflow-account.json`（ACL 仅当前用户）与服务进程内存中，未写入仓库或文档。

## 1. 它是什么

[qqflow-server](https://github.com/ren-yc/qqflow-server) 是一个只读的本地 QQ NT 聊天记录服务：用 SQLCipher 密钥打开 QQ 的 `nt_msg.db`（带 1024 字节 QQ 私有头），在内存里建索引，通过 `127.0.0.1:5032` 提供 HTTP/SSE；它的 `mcp` 子命令把这些查询暴露成 8 个 stdio MCP 工具。

```
QQ NT 桌面端
  └─ nt_msg.db (+ WAL)  ← 只读，不复制、不修改
        │ SQLCipher 解密 + 自定义偏移 VFS
        ▼
qqflow-server serve（127.0.0.1:5032，token 鉴权）
        ▲ HTTP + Bearer token（仅回环）
        │
qqflow-server mcp（stdio，不持有数据库密钥）
        │
DSH @deepseek-ai/dsh-mcp-client（serverName=qqflow）
        │
mcp__qqflow__list_sessions / get_messages / … → 模型
```

安全设计的核心是**分离**：MCP 进程不接触数据库密钥，只持有 API token；密钥只存在于服务进程内存，服务只监听回环地址。

## 2. 组件与路径

| 组件 | 路径 |
| --- | --- |
| 源码（固定 tag） | `{{WORKSPACE}}\vendor\qqflow-server-0.11.1\` |
| 发布二进制 | `...\target\release\qqflow-server.exe`（21,107,200 字节，SHA256 `2FC1A294…E95EF`） |
| DSH 插件包 | `{{WORKSPACE}}\bundle-qqflow-mcp\`（`@local/qqflow-mcp@1.0.0`） |
| 启动器 | `bundle-qqflow-mcp\launcher.ps1`（DSH 调用的唯一入口） |
| 服务数据目录 | `%LOCALAPPDATA%\qqflow-server\`（`launcher-server.*.log` 在需要时生成） |
| API token | Windows 凭据管理器：服务名 `qqflow-server`，用户名 `http-api-token` |
| 辅助脚本 | `scripts\qqflow-mcp-probe.mjs`、`scripts\qqflow-register-account.mjs` |
| 合成测试库 | `artifacts\fake-qq\335663881\nt_qq\nt_db\nt_msg.db` |
| 验证记录 | `artifacts\qqflow-verification.json` |

## 3. 前置条件

- Windows 10/11 x64；已登录的 **QQ NT** 桌面端（本机为 9.9.33.51552，数据在 `{{QQ_DATA_DIR}}\<QQ号>\nt_qq\nt_db\`，因为“文档”目录被重定向）。
- 服务端要求数据库密钥由用户自行提供；本工具**不做密钥提取**。
- 重新构建需要：Rust（rustup）、MSVC（含 C++ 桌面开发）、Strawberry Perl、NASM、CMake。本机均已具备。
- DSH 自带 Node 运行时（v24.21.0）用于辅助脚本。

## 4. 从源码构建（已构建，可复现）

### 4.1 获取固定版本

```powershell
# 源码 tarball 固定为 tag v0.11.1；SHA256 记录在 artifacts\qqflow-verification.json
# https://codeload.github.com/ren-yc/qqflow-server/tar.gz/refs/tags/v0.11.1
```

上游 `rust-toolchain.toml` 固定 rustc **1.97.1**；本机因 `static.rust-lang.org` 不可达，实际用 **stable 1.99.1** 构建（`RUSTUP_TOOLCHAIN=stable-x86_64-pc-windows-msvc`）。行为验证通过，但严格可复现性低于上游声明。

### 4.2 构建命令（本机实测路径）

```powershell
$root = "{{WORKSPACE}}"
# 关键：依赖源码路径必须是纯 ASCII，否则 vendored OpenSSL / aws-lc-sys
# 的 perl/nasm 会在含中文的用户目录上失败（本机实测）。
$env:CARGO_HOME = "$root\cargo-home"
$env:TMP = "$root\tmp"; $env:TEMP = "$root\tmp"; $env:HOME = "$root\home"
$env:RUSTUP_TOOLCHAIN = "stable-x86_64-pc-windows-msvc"

powershell -ExecutionPolicy Bypass -File `
  "$root\vendor\qqflow-server-0.11.1\scripts\build.ps1" build --release --locked
```

构建耗时约 7 分钟，产物 `target\release\qqflow-server.exe`。

> 本机在 vendor 目录写了 `.cargo\config.toml`，把 crates 源指向 `rsproxy.cn` 稀疏镜像以避开 crates.io 下载超时；`Cargo.lock` 的校验和仍然生效，锁定版本未变化。

### 4.3 可选：重建合成验证库

```powershell
# 只用于没有真实数据库密钥时做端到端验证；不会触碰真实 QQ 数据
powershell -File "$root\vendor\qqflow-server-0.11.1\scripts\build.ps1" `
  build --release --locked --features testing --example make_fake_db
& "$root\vendor\qqflow-server-0.11.1\target\release\examples\make_fake_db.exe" `
  "$root\artifacts\fake-qq\335663881\nt_qq\nt_db"
# 输出 DB / QQ / KEY（合成密钥 0123456789abcdef，仅测试用）
```

## 5. 首次配置

### 5.1 启动服务端

```powershell
$exe = "{{WORKSPACE}}\vendor\qqflow-server-0.11.1\target\release\qqflow-server.exe"

# 推荐：由 DSH 启动器按需自动拉起（隐藏窗口）
# launcher.ps1 会检测 127.0.0.1:5032，未运行则启动 serve，然后交给 `qqflow-server mcp`

# 手动启动（排障时便于看日志）
Start-Process -FilePath $exe -ArgumentList @('serve','--host','127.0.0.1','--port','5032') `
  -WindowStyle Hidden -RedirectStandardOutput "$env:LOCALAPPDATA\qqflow-server\server.out.log" `
  -RedirectStandardError "$env:LOCALAPPDATA\qqflow-server\server.err.log"
Invoke-RestMethod http://127.0.0.1:5032/health
```

首次启动会生成 64 位十六进制 API token 并写入 Windows 凭据管理器；日志里只在**首次生成**时打印一次 token。之后用：

```powershell
& $exe token        # 打印 token（不要把它发给模型或写进仓库）
```

### 5.2 确认服务状态

```powershell
(Invoke-RestMethod http://127.0.0.1:5032/health) | ConvertTo-Json -Compress
# 未注册账号时 account=unregistered；注册后 ready
```

### 5.3 获取数据库密钥并注册账号

> 这是唯一需要额外工具的步骤，也是整个链路里最敏感的一步。qqflow-server **不做**密钥提取；请使用你信任的方式（例如 QQBackup/qq-win-db-key 一类的开源提取器）。注意：部分提取脚本要求以调试方式**重启 QQ 并重新登录**，会中断当前 QQ 会话，请先评估风险。不要在不清楚脚本行为时运行来历不明的提取器。

准备 `account.json`（放在仓库外，例如 `%USERPROFILE%\.qqflow-account.json`）：

```json
{
  "qq": "<QQ号>",
  "db_path": "D:\\Firefly\\Documents\\Tencent Files\\<QQ号>\\nt_qq\\nt_db\\nt_msg.db",
  "key": "<16 字节数据库密钥>",
  "base_url": "http://127.0.0.1:5032"
}
```

注册并等待 `ready`：

```powershell
$env:QQFLOW_SERVER_EXE = "{{WORKSPACE}}\vendor\qqflow-server-0.11.1\target\release\qqflow-server.exe"
node {{WORKSPACE}}\scripts\qqflow-register-account.mjs {{USER_HOME}}\.qqflow-account.json
```

脚本从凭据库取 token，只打印注册状态与消息数，不回显 token 或密钥。

**本次真实注册记录（2026-12-05，用户授权）**：

- 使用 QQBackup/qq-win-db-key 的 Windows NTQQ 脚本提取密钥；该脚本会关闭 QQ、以调试器重启并需要重新登录。全程按用户确认执行，QQ 现已恢复正常运行。
- 本机 `versions` 目录同时存在 `9.9.33-51552` 与 `9.9.37-54395`，但 QQ 实际加载的是 **9.9.33-51552** 的 `wrapper.node`；首次用 9.9.37 的路径导致断点未命中。改用 9.9.33 路径后提取成功。
- 上游脚本在同时存在多个版本目录时动态阶段会再次探测并报错，本地副本加了 `-WrapperNodePath` 推导安装目录的 fallback 补丁（见 `artifacts/qq-win-db-key/`）。
- 提取日志位于 `%LOCALAPPDATA%\qqflow-server` 并设了 ACL；密钥转存到 `%USERPROFILE%\.qqflow-account.json` 后日志已删除。密钥未出现在仓库、文档或对话中。
- 注册结果：`state=ready`，`messages=178847`；账号切换前需先 DELETE 旧账号（同一进程只绑定一个账号）。

**同一服务进程一次只能绑定一个 QQ 账号。** 切换账号需先注销：

```powershell
$tok = & $exe token
Invoke-RestMethod -Method Delete -Uri "http://127.0.0.1:5032/api/v1/accounts/<旧QQ>" -Headers @{ Authorization = "Bearer $tok" }
# 然后再用新账号执行注册
```

**服务端重启后账号会丢失**（库密钥只存内存）：重新运行上面的注册脚本即可，它会读取 `%USERPROFILE%\.qqflow-account.json` 中的账号与密钥。

### 5.4 DSH 工具（已激活）

插件包 `@local/qqflow-mcp@1.0.0` 已安装并写入 profile；DSH 重启后 `include:qqflow-mcp` 行已激活，当前可用工具：

```
mcp__qqflow__list_sessions
mcp__qqflow__get_messages
mcp__qqflow__get_messages_raw
mcp__qqflow__search_messages
mcp__qqflow__get_contacts
mcp__qqflow__get_media
mcp__qqflow__group_members
mcp__qqflow__sync_now
```

本机已实际通过 DSH 工具调用验证：`list_sessions` 返回真实账号的会话（`limit=10`），此前的合成库验证也通过。若未来重启后工具缺失，先确认 Plugins 中 `QQ 聊天记录连接` 已启用，再用独立探针确认：

```powershell
node {{WORKSPACE}}\scripts\qqflow-mcp-probe.mjs
```

## 6. 日常使用

### 6.1 工具与典型提示词

| 任务 | 工具 | 示例说法 |
| --- | --- | --- |
| 找会话 | `list_sessions` | “列出我最近活跃的 QQ 群会话，按最后消息时间排序。” |
| 读消息 | `get_messages` | “读群 10001 最近 30 条消息，总结讨论。” |
| 原生字段 | `get_messages_raw` | “把某会话的原始消息（含发送者与 localType）导出成表格。” |
| 会话内搜索 | `search_messages` | “在群 10001 里搜‘部署’，列出上下文。” |
| 联系人 | `get_contacts` | “找备注里包含‘老师’的联系人。” |
| 群成员 | `group_members` | “列出这个群的成员及其群名片。” |
| 媒体地址 | `get_media` | “这条消息的图片怎么看？”（只给需要鉴权的 HTTP 地址，不下发字节） |
| 立即同步 | `sync_now` | “刚发的消息还没出现，触发一次增量同步。” |

### 6.2 调用要点

- **先 `list_sessions` 拿 `username`**：群聊是群号，私聊是对端 uid；之后传给 `get_messages` 的 `talker`。
- **分页**：MCP 侧 `limit` 默认 50、上限 200；单次输出约 32 KB，超出返回 `truncated: true` 与 `nextOffset`，按 `nextOffset` 续拉（同时回填 `sinceResolved`，不要重发 `7d` 这类相对时间）。
- **`sync_now` 是唯一写动作**：推进服务端同步水位并可能导出媒体；不影响 QQ 本身。
- **媒体**：`get_media` 只返回 `http://127.0.0.1:5032/api/v1/media/<handle>`，需要 `Authorization: Bearer <token>`；模型没有 token，因此拿不到字节。需要文件时由你在本机用 token 取。
- **数据离机提示**：所有工具描述与 `initialize.instructions` 都写明“输出会进入模型上下文（对话内容离开本机）”。

## 7. 故障排查

| 现象 | 原因 / 处理 |
| --- | --- |
| `mcp__qqflow__*` 不出现 | 安装新 bundle 后 Host 可能提示 `restart-required`，重启 DSH 后再确认；仍无则检查 Plugins 中 `QQ 聊天记录连接` 是否启用 |
| 工具调用返回 503 | 服务端已运行但没有账号处于 `ready`：执行 5.3 注册；或账号在 `error`（多为密钥错误/过期） |
| 401 Unauthorized | token 不匹配：`qqflow-server token` 取当前 token；确认 MCP 子进程能访问 Windows 凭据管理器（本机已验证） |
| 注册返回 `invalid_db_path` | `db_path` 指向的 `nt_msg.db` 不存在；Windows 的“文档”可能被重定向，先用资源管理器确认实际路径 |
| 账号 `error`，提示“疑似密钥已轮换” | 数据库密钥过期（QQ 升级/重装常见）；重新提取密钥再注册 |
| 端口 5032 被占用 | `Get-NetTCPConnection -LocalPort 5032` 看占用者；启动器检测到端口被占用会直接复用（可能是别的程序） |
| 服务端无法启动、日志显示创建数据目录拒绝访问 | 本机曾遇到首次创建 `%LOCALAPPDATA%\qqflow-server` 被拒；手动创建该目录后重启即可 |
| 构建时 nasm/perl 报路径乱码 | CARGO_HOME/TMP 不能在含中文的路径下；按 4.2 改用 ASCII 工作目录重建 |
| QQ 升级后工具报解析错误 | QQ 表结构可能变化；更新 qqflow-server 版本并重新注册账号 |
| 想看服务日志 | 启动器日志：`%LOCALAPPDATA%\qqflow-server\launcher-server.err.log`；手动启动时看 5.1 的重定向文件 |

## 8. 升级、停用与卸载

```powershell
# 升级：取新 tag -> 按 4.2 重建 -> 更新 bundle-qqflow-mcp\launcher.ps1 里的 $exe 路径 -> 重启 DSH
# 停用插件：Plugins 中关闭 `QQ 聊天记录连接`（不影响服务端）
# 停止服务：Get-NetTCPConnection -LocalPort 5032 | ForEach-Object { Stop-Process -Id $_.OwningProcess }
# 注销账号（保留服务端）：DELETE /api/v1/accounts/<QQ>（Bearer token）
# 彻底清理：
#   1) Anytype? 无关；QQ 侧无需改动，服务端只读
#   2) 删除 %LOCALAPPDATA%\qqflow-server 下日志与导出媒体
#   3) 控制面板 → 凭据管理器 → 删除 qqflow-server / http-api-token
#   4) 移除插件：Plugins 中移除 @local/qqflow-mcp，或 plugin_manager remove_bundle
```

## 9. 安全建议（摘要，详见安全审查报告）

1. 数据库密钥只交给服务端一次，留在内存；不要把密钥写进插件配置、聊天或仓库。
2. API token 只存凭据管理器；不要复制到对话里。
3. 服务端保持默认 `127.0.0.1` 绑定；不要用 `--host 0.0.0.0` 暴露到局域网。
4. 聊天记录会进入模型上下文和 DSH 会话日志；敏感会话请用独立 profile 或在授权前评估。
5. 本工具只读 QQ 数据库；`sync_now` 只推进服务端水位并可能导出媒体，不修改 QQ 数据。
6. 依赖审计发现 9 个包的公开安全公告（多为 HTTP/TLS 传输面，本部署走 stdio + 回环 HTTP 未见直接可利用路径）；升级上游版本前请阅读报告的缓解分析。

## 附录：已验证证据（2026-12-05）

- 二进制：`qqflow-server.exe`，21,107,200 字节，SHA256 `2FC1A294746BA18BA6607CC08370A2783E9D11C14C4E5D1CAB924AE487AE95EF`
- `Cargo.lock`：315 个包，SHA256 `620572C0…3EDCA5`
- 独立 MCP 探针：协议 `2025-06-18`，8 个工具，schema 4,684 字节
- 合成库：56 条消息；`list_sessions` 返回 11 个会话；`get_messages` 与 `group_members` 均返回预期数据
- 启动器：停止服务后由它自动拉起（端口 false→true）；无 `QQFLOW_TOKEN` 环境变量时仍能经凭据管理器工作
- 绑定：`127.0.0.1:5032`（仅回环）
- DSH：`@local/qqflow-mcp@1.0.0` 已安装；重启后 `include:qqflow-mcp` 激活，经 DSH 工具调用 `list_sessions`（5 条，截断）与 `get_messages`（群 `10001`，2 条）成功
- 真实账号（2026-12-05）：`state=ready`，索引 178,847 条消息；经 DSH `mcp__qqflow__list_sessions`（limit=10）返回真实会话
- 密钥位置：`%USERPROFILE%\.qqflow-account.json`（ACL 仅当前用户）；提取日志已删除；工作区未发现密钥
