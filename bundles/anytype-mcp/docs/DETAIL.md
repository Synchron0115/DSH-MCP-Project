# Anytype 知识库连接

把 [Anytype](https://anytype.io) 桌面端的本地 API 通过官方开源 MCP 服务器桥接到 DeepSeek Harness。连接建立后，代理可以像使用内置工具一样检索与整理你的加密知识库。

## 提供的工具

服务器根据 Anytype 本地 OpenAPI 文档动态生成工具，名称统一为 `mcp__anytype__API-*`，例如：

- `API-list-spaces`、`API-get-space`：查看已授权的空间
- `API-search-global`、`API-search-space`：跨空间/空间内全文检索
- `API-list-objects`、`API-get-object`：列出或读取对象（页面、任务、笔记等）
- `API-list-properties`、`API-list-types`、`API-get-type`：查看属性、类型与结构
- `API-create-object`、`API-patch-object`、`API-delete-object`：创建、编辑、删除对象
- `API-upload-file`、`API-download-file`：上传/下载附件

工具数量与名称由服务器启动时抓取的 API 文档决定，升级 Anytype 或服务器后可能变化；升级后请重启 Harness 或重载本插件。

## 配置

本插件只负责启动并登记 MCP 服务器，连接参数位于本包的 `cordis.patch.yml`：

- 服务器：`anytype-mcp` v2.0.3（`anytype-mcp-2.0.3/bin/cli.mjs`，本地构建）
- 密钥：`%USERPROFILE%\.dsh\anytype\mcp.env`（Node `--env-file` 读取，仅当前用户可读写）
- 本地 API：`http://127.0.0.1:31009`

密钥在 Anytype 桌面端的 API Keys/配对流程中创建；权限与可见空间由配对时授予的 grant 决定。**只读 grant 下写类工具会被 Anytype 拒绝**，工具本身仍然列出。

## 使用与限制

- 需要 Anytype 桌面端正在运行；未运行时连接失败，服务器会按重连策略自动重试。
- 读到的知识库内容会进入本机会话记录与模型上下文，请自行评估敏感内容。
- 上传工具接受本机文件路径，下载工具把文件写入系统临时目录；请只让代理处理可信内容。
- 完整的安全分析与操作说明见工作区 `docs/工具安全审查报告.md` 与 `docs/使用说明.md`。

## 卸载

在 Plugins 中移除 `@local/anytype-mcp`，并删除 `%USERPROFILE%\.dsh\anytype\mcp.env`；如需彻底吊销访问，请在 Anytype 桌面端删除对应 API Key。
