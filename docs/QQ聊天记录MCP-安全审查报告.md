# QQ 聊天记录 MCP 桥接：工具安全审查报告

> 审查日期：2026-12-05 · 对象：qqflow-server v0.11.1（Rust/MIT）本地构建 + DSH `@local/qqflow-mcp` 集成
> 方式：安全关键代码逐行通读 + 依赖漏洞库查询（OSV）+ 只读运行验证；未做渗透测试与模糊测试
> 总体结论：**在「本机单用户 + 默认回环 HTTP + stdio MCP + 用户自有数据库」前提下，风险为中低。** 未发现可让远程未授权者读取或篡改 QQ 数据的路径；主要风险是**聊天内容按设计离开本机**、**依赖中存在 9 个包的公开安全公告**（本部署大多不可利用，但需跟踪升级）、以及自定义 SQLite VFS 的 unsafe 代码未经模糊测试。DSH 端到端已在合成库与真实账号上验证通过（真实账号 178,847 条消息，只读索引；8 个工具实际调用成功）。

## 1. 审查范围与方法

| 项 | 内容 |
| --- | --- |
| 源码 | `vendor\qqflow-server-0.11.1\`，tag `v0.11.1`，MIT |
| 构建 | 本地 MSVC Release；`qqflow-server.exe` 21,107,200 字节，SHA256 `2FC1A294746BA18BA6607CC08370A2783E9D11C14C4E5D1CAB924AE487AE95EF` |
| 锁文件 | `Cargo.lock` 315 个包，SHA256 `620572C0F3312CB17762969B4A7BE6E46C7E87B9924268AD8571948E163EDCA5` |
| 集成 | `bundle-qqflow-mcp\`（配置型 bundle + `launcher.ps1`），DSH `@deepseek-ai/dsh-mcp-client`，`serverName=qqflow` |
| 依赖审计 | OSV `querybatch` 覆盖 Cargo.lock 全部 315 个包（2026-12-05） |
| 动态验证 | 合成 SQLCipher 夹具 + 真实账号只读注册（178,847 条消息）；独立 MCP 探针；启动器冷启动；DSH 工具实测 |
| 未覆盖 | 真实数据的写/删测试、渗透测试、模糊测试、QQ 客户端协议完整性、真实库上的内存安全动态检测 |

### 逐行审查覆盖面

**逐行通读**（安全关键，约 2,000 行）：`src/mcp.rs`（MCP 工具面全部 556 行）、`src/server/auth.rs`（68）、`src/keystore/mod.rs`（52）、`src/db/decrypt.rs`（238）、`src/db/vfs.rs`（350）、`src/pathsafe.rs`（前 230 行核心规则）、`src/logging.rs`（83）、`src/server/handlers/mod.rs`（145）、`src/server/routes.rs`、`src/db/scan.rs`（178）。

**定向审查**（安全相关段落，约 7,000 行）：`src/server/mod.rs`（启动/绑定/token/注销清理/单账号不变式）、`src/cli.rs`（token 来源链、mcp 分派、嵌入面）、`src/config.rs`（token 生成/凭据库/常量时间比较）、`src/server/handlers/accounts.rs`（注册/密钥处理）、`src/store/media.rs`、`src/store/media_export.rs`（路径包含）、`src/store/names.rs`（SQL 拼接）、`src/export.rs`（导出物 token 扫描）、`src/api.rs`（嵌入承诺面）、`bundle-qqflow-mcp\launcher.ps1`（38 行全文）。

**未逐行**：`src/sync/*`、`src/store/index.rs`/`query.rs` 的大部分、`src/parser/*` 的协议细节、`tests/*`（约 8,000 行）。全仓 `src` 共 17,276 行，本次未声称全仓逐行。

## 2. 架构与信任边界

```
[QQ NT 数据库 nt_msg.db + WAL]        ← 用户本地隐私数据（不可信内容，可含提示注入）
        │ SQLCipher 解密（只读，偏移 VFS）
        ▼
[qqflow-server serve :5032]           ← 持有 16 字节数据库密钥（仅内存）+ API token
        │ HTTP，Bearer token，默认仅 127.0.0.1
        ▼
[qqflow-server mcp]                   ← 不持有数据库密钥；只持有 API token
        │ stdio JSON-RPC（DSH 子进程）
        ▼
[DSH 会话日志 + 模型请求]              ← 工具输出进入模型上下文与会话记录
```

资产与边界：

1. **QQ 聊天记录**：个人隐私；任何被允许的工具调用都可把内容带进模型上下文。
2. **数据库密钥**：只存在于服务进程内存；不落盘、不进 MCP 进程。
3. **API token**：64 位十六进制，存 Windows 凭据管理器；MCP 从凭据库读取。
4. **本机用户边界**：同一 Windows 账户下的进程本来就能读凭据库/进程内存；本工具不承诺防御本机同用户攻击者。
5. **服务绑定**：默认 `127.0.0.1`；`--host 0.0.0.0` 会把鉴权后的 HTTP API 暴露给局域网（无 TLS）。

## 3. 数据流与 MCP 工具面

启动时服务端 `scan_accounts()` 只做平台路径发现（Windows：`<文档>\Tencent Files\<QQ号>\nt_qq\nt_db\nt_msg.db`），账号先处于 `awaiting_key`；客户端用 `POST /api/v1/accounts`（Bearer token）提交 `{qq, key, db_path}` 后才解密建索引。**同一进程最多一个绑定账号**（`bound_account` 不变式，`src/server/mod.rs:103-115`），切号需先 DELETE。

MCP 面共 **8 个工具**（`src/mcp.rs:246-516`），schema 合计 4,684 字节：

| 工具 | 注解 | 说明 |
| --- | --- | --- |
| `list_sessions` / `get_messages` / `get_messages_raw` / `search_messages` / `get_contacts` / `get_media` / `group_members` | `read_only_hint = true` | 只读查询；输出约 32 KB 预算，超出截断并给 `nextOffset` |
| `sync_now` | 无 read-only 注解 | 唯一写动作：推进服务端同步水位，可能触发媒体导出 |

MCP `initialize.instructions` 与每个工具的 description 都写明“输出会进入模型上下文（对话内容离开本机）”（`src/mcp.rs:32-33, 519-533`）。`get_media` 刻意只返回需 Bearer 鉴权的 HTTP 地址，不下发字节（`src/mcp.rs:451-462`）。

## 4. 发现清单

等级：**高**（低条件即可造成实质影响）· **中**（需特定配置/本机条件）· **低**（影响有限或需高门槛）· **信息**（正向确认/提示）。

### F-01【中】依赖中存在 9 个包、18 条公开安全公告

- **证据**：OSV 查询 `Cargo.lock` 结果（`artifacts/osv-qqflow.json`、`artifacts/osv-advisories-qqflow.json`）：

| 包 | 锁定版本 | 公告 | 修复版本 | 在本部署中的可利用性 |
| --- | --- | --- | --- | --- |
| `libsqlite3-sys` | 0.37.0 | RUSTSEC-2026-0459 / CVE-2026-119375 | 0.39.0（需 rusqlite 0.41） | **最相关**：攻击者需能写入受害者的 `nt_msg.db` 与**页大小不同的 `-wal`** 同对文件，诱导查询返回进程内存残留；服务端把数据库密钥放在内存，理论上可被间接读取。正常使用中数据库由 QQ 本机写入，门槛是本机文件写权限。 |
| `rmcp` | 3.5.0 | RUSTSEC-2026-0457/0461/0462 | 3.6/3.7/3.9 | 三条均针对 **Streamable HTTP 传输 / OAuth 客户端 / HTTP 客户端**；本项目只用 `transport-io`（stdio）且 MCP 侧无 HTTP 入站，**不可达**。 |
| `rustls` | 0.23.45 | RUSTSEC-2026-0346～0349（4 条） | 0.23.46 | 仅 HTTPS 客户端路径；本部署服务端与 MCP 全走明文回环 HTTP，**默认不可达**。若把 `QQFLOW_BASE_URL` 指向远程 HTTPS 才相关。 |
| `rustls-webpki` | 0.103.15 | RUSTSEC-2026-0382 | 0.103.16 | 同上，TLS 证书校验路径。 |
| `webpki-root-certs` | 1.0.9 | RUSTSEC-2026-0383 | 1.0.10 | 同上。 |
| `url` | 2.5.8 | RUSTSEC-2026-0592 | 2.5.9 | 嵌套 `blob:` URL 的 `origin()` 栈溢出；本服务不解析用户提供的 URL。 |
| `tokio` | 1.53.1 | RUSTSEC-2026-0386 | 1.53.3 | `AsyncFd` I/O safety，主要影响 Unix；Windows 构建不涉及该路径。 |
| `rustix` | 1.1.4 | RUSTSEC-2026-0486 | 1.1.6 | xattr 仅 Unix；Windows 不编译该代码路径。 |
| `chrono` | 0.4.45 | RUSTSEC-2026-0543（unmaintained） | —（无修复） | 维护性风险，非漏洞；仅用于时间格式化。 |

- **影响**：默认配置下没有远程可利用链；`libsqlite3-sys` 是本机文件攻击面，其余大多为 TLS/HTTP 传输面或非 Windows 路径。
- **建议**：跟进上游把 rusqlite 升到 0.41 / libsqlite3-sys 0.39，并升级 rmcp/rustls/tokio/url 等；升级后重跑本报告第 6 节验证。在升级前，不要将 `QQFLOW_BASE_URL` 指向远程 HTTPS 地址。
- **验证**：OSV 数据静态查询；未做漏洞利用验证。

### F-02【中】自定义 SQLite VFS 含大量 unsafe 代码，未见模糊测试证据

- **证据**：`src/db/vfs.rs:126-315` 实现 `sqlite3_io_methods` 全套回调，直接操作裸指针、`Layout` 分配与 `unsafe impl Sync/Send`；`xFileSize` 减去 1024、`xRead/xWrite/xFetch` 加偏移，`xTruncate` 原样委托（只读打开下不触发写）。运行验证 `open_live` 使用 `SQLITE_OPEN_READ_ONLY`（`src/db/decrypt.rs:145-170`）。
- **影响**：若 VFS 偏移/生命周期有误，可能造成 SQLite 层崩溃或内存错误；只读打开降低了破坏数据的可能，但进程内仍可能出现 UB。
- **建议**：升级上游版本时关注该模块变更；用真实库做回归（上游提供 `real_db_groundtruth` 忽略测试）；不要在不可信文件系统/网络盘上打开数据库。
- **验证**：仓库测试含 VFS 单元断言；本次未做 fuzz/ASAN。

### F-03【中】聊天内容按设计离开本机

- **证据**：`src/mcp.rs:32-33, 451-462, 519-533` 明确提示；DSH 侧工具结果进入会话日志与模型请求（DSH 机制）。
- **影响**：任何被调用的消息/联系人输出都会发给模型提供方并持久化在 `%USERPROFILE%\.dsh\sessions`；这是功能本身，不是缺陷，但属于最高频的实际风险。
- **建议**：只让代理访问必要会话；用独立 DSH profile/会话；避免在提示中引用敏感群；定期清理会话日志。

### F-04【中】API token 在首次生成时会打印到 stderr/日志

- **证据**：`src/config.rs:244-265`：首次生成 token 时 `tracing::info!("[init] 生成新 API token: {token}")`；凭据库不可用时降级为会话级 token 并 `warn!` 打印。`src/logging.rs:50-64` 把这两处列为脱敏红线的**唯一例外**（理由：不打印就再也拿不到）。
- **影响**：若服务由启动器重定向日志到文件，token 会落在 `%LOCALAPPDATA%\qqflow-server\*.log`；能读该文件的同用户进程可冒充客户端调用本地 API。本次验证中首次启动日志确实含 token，已删除该日志文件。
- **建议**：首次启动后立即用 `qqflow-server token` 确认 token 已入凭据库，随后清理首次启动日志；限制日志目录 ACL；不要把服务日志贴进对话。

### F-05【中】token 支持查询串传输，可能进入 URL 日志

- **证据**：`src/server/auth.rs:1-24` 接受 `Authorization: Bearer` 与 `?access_token=`；`?access_token=` 是 SSE 等场景的便利通道。查询串更容易出现在代理/浏览器历史/Referer。
- **影响**：本机场景下风险有限；若把 API 暴露到局域网或经反向代理，token 可能被记录。
- **建议**：默认用 Bearer 头（MCP/脚本均如此）；保持回环绑定；需要 SSE 时优先用头（curl/客户端支持自定义头）。

### F-06【低】数据库密钥经明文回环 HTTP body 传入

- **证据**：`POST /api/v1/accounts` 的 JSON body 含 `key`（`src/server/handlers/accounts.rs:40-47, 115-130`）；`validate_key` 只校验 16 字节可打印 ASCII 且错误不回显（`src/keystore/mod.rs:21-30`）；密钥仅进内存（`src/keystore/mod.rs:1-9`）。
- **影响**：回环 HTTP 不加密；本机管理员可抓包/读内存。任何能调用 API 的本机 token 持有者也能提交任意 `db_path` 让服务打开（只读）。
- **建议**：保持默认回环；注册脚本在本地执行，不经过网络；轮换密钥时重启服务。

### F-07【低】`--host 0.0.0.0` 可把 API 暴露到局域网且无 TLS/CORS

- **证据**：`src/config.rs:64-79` 默认 `127.0.0.1`，`--host` 可改；`src/server/routes.rs` 无 CORS/Origin 中间件；鉴权只靠 token。
- **影响**：若显式绑定到非回环地址，任何能访问该端口的人可尝试 token（常量时间比较降低时序风险），但无 TLS 保护 token 与聊天内容。
- **建议**：文档明确只用回环；如确需远程，用 SSH 隧道/反向代理 + TLS，不要直接暴露。

### F-08【低】表名直接拼接进 SQL（来自数据库自身）

- **证据**：`src/store/names.rs:203-241`：`list_tables` 从 `sqlite_master` 读表名，`probe_table` 用 `format!("SELECT * FROM \"{table}\" ...")` 与 `PRAGMA table_info(\"{table}\")` 拼接；未对表名中的 `"` 转义。连接为只读。
- **影响**：需向 token 持有者提供恶意数据库文件才能触发；即使注入，也只读连接，影响限于查询/崩溃。正常 QQ 数据库表名固定。
- **建议**：接受（本机可信数据库），或上游改为绑定参数/转义。

### F-09【低】`sync_now` 是模型可触发的写动作

- **证据**：`src/mcp.rs:504-515`；无 `read_only_hint`；服务端会推进水位并可能导出媒体到 `%LOCALAPPDATA%\qqflow-server\api-media`。
- **影响**：不修改 QQ 数据，但会产生磁盘文件与同步状态变化；可被提示注入诱导反复触发。
- **建议**：明确告知使用者；MCP 工具描述已注明；如不需要可在配置层不暴露（当前 DSH 无工具级过滤）。

### F-10【信息】DSH 插件需要重启才能激活

- **证据**：首次 `plugin_manager install_bundle` 返回 `application: restart-required`（`restartReason: package-moved`）；profile `package.json` 与 `dsh.profile.bundles` 已写入，但运行中的 Host 无法发布新的包解析映射（DSH 源码 `recompose` 的 `package-moved` 分支）。**重启 DSH 后** `include:qqflow-mcp` 已激活，8 个工具注册成功；经 DSH 工具实际调用 `list_sessions` 与 `get_messages` 均返回合成库数据。
- **影响**：首次安装后到重启前，工具不可用；这不是安全缺陷，但容易被误判为“已配置”。可用性影响已通过文档和本次重启验证消除。
- **建议**：安装新 bundle 后按提示重启 DSH；重启后确认 Plugins 行与工具名；若仍失败，检查 bundle 是否启用与 profile 是否完整。

### F-11【信息】正向安全确认（减少风险的实现选择）

- **不做密钥提取**：`src/keystore/mod.rs:1-9` 明确不在进程内调试/PE 分析；密钥由用户外部工具提供。
- **只读活库**：`src/db/decrypt.rs:145-170` 以 `SQLITE_OPEN_READ_ONLY` + 偏移 VFS 打开真实 `nt_msg.db`，不复制、不写源库；`src/db/vfs.rs` 只为读设计。
- **路径包含**：`src/pathsafe.rs:66-115, 127-150` 处理 Windows 尾点/空格、ADS、设备名、`..`、`:`，并用 canonicalize 包含性检查；媒体导出/清理/读取均复用（`store/media.rs:245-282`、`server/mod.rs:582-616`、`store/media_export.rs`）。
- **token 比较常量时间**：`src/config.rs:286-296`；鉴权只接受 Bearer 头与查询串，body 中的凭据键被显式忽略（`server/handlers/mod.rs:98-151`）。
- **导出物防泄露**：导出写盘前扫描内容是否含 token 及其 JSON/URL 编码形态（`src/export.rs:226-230`）。
- **单账号不变式**：避免多账号索引/水位交叉污染（`server/mod.rs:103-115`）。
- **日志脱敏规则**：`src/logging.rs:50-64` 明确禁止记录完整密钥/token/消息正文（token 首次生成除外，见 F-04）。
- **MCP Debug 脱敏**：`src/mcp.rs:74-81` 手写 `Debug`，token 显示为 `<redacted>`。
- **不信任的 API 面**：MCP 不暴露账号注册/密钥接口，模型无法通过工具创建 API key。

### F-12【信息】构建可复现性偏差

- **证据**：上游 `rust-toolchain.toml` 固定 rustc 1.97.1；本机 `static.rust-lang.org` 不可达，实际使用 stable 1.99.1。为绕开 crates.io 下载停滞，在 vendor 内加了 `rsproxy.cn` 稀疏镜像配置（`Cargo.lock` 校验和仍生效）。为生成合成测试库新增了 `examples/make_fake_db.rs`（只在 `testing` feature 下编译，不进入发布二进制）。
- **影响**：二进制与上游 CI 产物不完全同源；镜像只影响下载、不影响锁定版本校验。
- **建议**：需要严格可复现时，在可访问 rustup 发布的网络重建并比对哈希；发布产物应记录构建环境。

## 5. 依赖与供应链

- 上游 MIT；CI 含 `cargo clippy -D warnings`、`cargo test --locked`、golden/契约测试；`AGENTS.md` 有隐私检查钩子。本次构建使用 `--locked`，未执行任何 npm/pip 安装脚本。
- 生产二进制静态链接 vendored SQLCipher/OpenSSL（`Cargo.toml`：`rusqlite` + `bundled-sqlcipher-vendored-openssl`）以及 reqwest/rustls；体积 21 MB。
- OSV 结果见 F-01 表；`pnpm audit` 不适用（Rust 项目）。
- 构建期依赖（Rust crate）没有从非官方源加载代码；镜像仅承载 `.crate` 字节且被 `Cargo.lock` 校验和验证。
- 未验证：GitHub 仓库签名/维护者 2FA、crates 发布者身份、vendor C 库（OpenSSL 3.6.3、SQLCipher）自身公告。

## 6. 运行期验证记录（合成库 + 真实账号只读）

| 检查 | 操作 | 结果 |
| --- | --- | --- |
| 版本 | `qqflow-server --version` | 0.11.1 |
| 二进制 | SHA256 | `2FC1A294746BA18BA6607CC08370A2783E9D11C14C4E5D1CAB924AE487AE95EF` |
| 服务绑定 | `Get-NetTCPConnection -LocalPort 5032` | `127.0.0.1:5032` |
| token | `qqflow-server token` | 输出长度 64（未记录值）；凭据管理器可用 |
| 合成库 | `examples/make_fake_db.exe` | `nt_msg.db` 99,328 字节，SQLCipher + 1024 字节头 + WAL；56 条消息 |
| 账号注册 | `POST /api/v1/accounts` + 轮询 | `indexing` → `ready`，`messages=56` |
| MCP 探针 | `qqflow-server mcp` 直接 stdio | 协议 `2025-06-18`；8 工具；schema 4,684 字节 |
| `list_sessions` | tools/call | `count=11`（合成会话） |
| `get_messages` | `talker=10001, limit=3` | `count=3`，含截断标记与 `nextOffset` |
| `group_members` | `chatroom=10001` | `count=4`（含群主与潜水成员） |
| 启动器冷启动 | 停服务 → DSH 同款启动器 | 端口 false→true；服务被自动拉起；未注册时工具调用返回预期 503 |
| 启动器无环境 token | 移除 `QQFLOW_TOKEN` 后经启动器 | MCP 经凭据管理器取 token 成功 |
| DSH 安装 | `plugin_manager install_bundle` | 首次 `restart-required`（`package-moved`）；重启后 `include:qqflow-mcp` 激活 |
| DSH 工具面 | `Config.listConfigs` + 工具注册 | 8 个 `mcp__qqflow__*` 工具可见 |
| DSH 端到端 | `mcp__qqflow__list_sessions`（limit=5） | `count=5`，`truncated=true`（合成库 11 个会话） |
| DSH 端到端 | `mcp__qqflow__get_messages`（talker=10001, limit=2） | `count=2`，返回消息与 `nextOffset` |
| 热加载尝试 | 临时 profile patch 行 | 未热生效（HMR 不监听 profile patch 文件）；已恢复备份，profile patch SHA256 与操作前一致 |
| 真实账号注册 | `POST /api/v1/accounts`（用户自有库密钥） | `indexing` → `ready`，`messages=178847`；数据库始终只读打开 |
| 真实 DSH 调用 | `mcp__qqflow__list_sessions`（limit=10） | 返回 10 个真实会话（内容不再记录） |
| 密钥提取（辅助工具） | QQBackup/qq-win-db-key Windows 脚本（用户授权） | 关闭并调试重启 QQ、重新登录；用实际加载的 9.9.33 wrapper.node 提取成功；密钥写入 ACL 保护的账户配置，临时日志已删除 |

### 6.1 辅助密钥提取器审查

qflow-server 自身不做密钥提取；本次真实注册使用辅助脚本 `QQBackup/qq-win-db-key` 的 `windows_ntqq_get_key.ps1`（仓库 License 标注为 Other/NOASSERTION，非标准 SPDX）。对该脚本只做了**运行前安全扫描与局部审查**，不是完整逐行审计：

- 未发现网络请求、持久化、计划任务或注册表写入；使用 `CreateProcessW(DEBUG_ONLY_THIS_PROCESS)` 启动 QQ、`WriteProcessMemory` 设置/恢复断点、`ReadProcessMemory` 读取密钥字符串，失败时 `TerminateProcess` 结束自己启动的调试进程。
- 会把 16 字节密钥打印到控制台；本次把输出重定向到 ACL 保护的日志，提取后立即写入 `%USERPROFILE%\.qqflow-account.json` 并删除日志。
- 上游脚本在多版本 `wrapper.node` 目录下动态阶段会再次探测并报错；本地副本加了 `-WrapperNodePath` 推导安装目录的 fallback。QQ 实际加载的是 `9.9.33-51552`，而 `9.9.37-54395` 目录并非运行时版本。
- 该过程会中断 QQ 会话并要求重新登录；仅在用户明确授权后执行。不要随意复用该脚本，使用前应重新审查并在必要时轮换凭据。

## 7. 残余风险与接受条件

可接受（当前部署）：

1. **聊天内容进入模型上下文/会话日志**——这是知识库/检索能力的前提，由使用者选择授权哪些会话。
2. **本机同用户攻击者**——可读凭据库/进程内存，本工具不承诺防御；与操作系统信任模型一致。
3. **依赖公告**——默认回环 + stdio 配置下 rmcp/rustls/url 等公告不可达；libsqlite3-sys 需本机文件写权限才能利用，且可跟踪上游升级。
4. **unsafe VFS**——只读打开、上游测试覆盖、无 fuzz；接受并跟踪上游。
5. **密钥提取过程（用户授权执行）**——辅助脚本会关闭/调试重启 QQ 并要求重新登录；密钥曾短暂出现在受 ACL 保护的临时日志中，提取后已删除，`%USERPROFILE%\.qqflow-account.json` 仅当前用户可读。若怀疑泄露，可重新提取/注销账号。

需避免：

- 把 `--host` 改为 `0.0.0.0` 或经反向代理暴露 API 而不加 TLS；
- 把 `QQFLOW_BASE_URL` 指向不可信远程 HTTPS 服务（会进入 rustls/HTTP 客户端的风险面）；
- 向该服务注册来源不明的 `nt_msg.db`（F-01 libsqlite3-sys 攻击面与 F-08）；
- 把 token/DB 密钥贴进聊天、脚本或仓库；
- 不审查就复用第三方密钥提取脚本（本次脚本为 Other/NOASSERTION 许可，只做了运行前扫描）。

## 8. 加固清单

- [x] 默认只绑 `127.0.0.1`；MCP 走 stdio
- [x] token 存 Windows 凭据管理器，不写配置
- [x] 数据库密钥只在服务进程内存；MCP 进程不接触
- [x] 只读打开源数据库（READ_ONLY + 偏移 VFS）
- [x] 路径包含检查（媒体导出/读取/清理）
- [x] key 校验错误不回显；token 常量时间比较；body 凭据键忽略
- [x] 导出物写盘前 token 泄露扫描
- [x] 安装与运行使用固定 tag 与 `--locked`；构建日志记录
- [x] 重启 DSH 激活插件并验证 `mcp__qqflow__*`（已用 `list_sessions`/`get_messages` 实测）
- [ ] 关注并升级 rusqlite/libsqlite3-sys、rmcp、rustls、tokio、url 等修复版本
- [ ] 首次启动后清理含 token 的首次日志；限制 `%LOCALAPPDATA%\qqflow-server` ACL
- [x] 真实账号：只使用自己信任的密钥提取方式，提取后核对密钥长度 16 字节
- [x] 真实账号注册并只读验证（178,847 条消息，DSH 工具实际返回真实会话）
- [x] 提取输出写 ACL 日志、提取后删除；账户配置 `%USERPROFILE%\.qqflow-account.json` 仅当前用户可读写
- [ ] QQ 升级/密钥轮换后重新提取并重新注册（旧密钥会失效）
- [ ] 不把服务暴露到局域网；如需远程，走 SSH 隧道/带 TLS 的反向代理
- [ ] 定期检查 QQ 升级后的表结构兼容性并重新注册

## 9. 附录

### A. MCP 工具全表

`list_sessions`、`get_messages`、`get_messages_raw`、`search_messages`、`get_contacts`、`get_media`、`group_members`（以上 `read_only_hint=true`）、`sync_now`（唯一写动作）。

### B. 关键证据文件

- 源码：`vendor\qqflow-server-0.11.1\src\`（行号引用均相对该目录）
- 构建/验证：`artifacts\qqflow-verification.json`
- OSV 原始结果：`artifacts\osv-qqflow.json`、`artifacts\osv-advisories-qqflow.json`
- 合成库：`artifacts\fake-qq\335663881\nt_qq\nt_db\`
- 探针/注册脚本：`scripts\qqflow-mcp-probe.mjs`、`scripts\qqflow-register-account.mjs`
- DSH 配置：`bundle-qqflow-mcp\cordis.patch.yml`、`bundle-qqflow-mcp\launcher.ps1`

### C. 审查限制

- 真实账号已只读注册并验证（178,847 条消息），但未做写入/删除/上传测试；合成库用于回归，真实库上的深层内存安全未做动态验证。
- 未做渗透/模糊测试；unsafe VFS 与 SQLite C 库的深层内存安全未经动态验证。
- 密钥提取辅助脚本只做了运行前扫描与局部审查（见 6.1），不是完整逐行审计；其许可为 Other/NOASSERTION。
- OSV 依赖公开 advisory 数据；0-day 与未公开问题不在覆盖内。
- 未审查 qqflow-server 之外的其他工具；QQ 客户端协议解析完整性不在本次范围。
