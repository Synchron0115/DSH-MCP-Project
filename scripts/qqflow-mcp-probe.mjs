#!/usr/bin/env node
/**
 * Minimal MCP stdio probe for qqflow-server's `mcp` subcommand.
 *
 * Speaks newline-delimited JSON-RPC directly. Requires a running qqflow-server
 * and its API token in QQFLOW_TOKEN (or the OS credential store).
 *
 * Usage:
 *   node scripts/qqflow-mcp-probe.mjs [--tool=list_sessions] [--json]
 */
import { spawn } from "node:child_process";
import readline from "node:readline";

const EXE =
  process.env.QQFLOW_SERVER_EXE ||
  "{{WORKSPACE}}/vendor/qqflow-server-0.11.1/target/release/qqflow-server.exe";
const BASE = process.env.QQFLOW_BASE_URL || "http://127.0.0.1:5032";
const asJson = process.argv.includes("--json");
const toolArg = process.argv.find((arg) => arg.startsWith("--tool="));
const argsArg = process.argv.find((arg) => arg.startsWith("--args-json="));
const callArgs = argsArg ? JSON.parse(argsArg.slice("--args-json=".length)) : {};
const flag = (name) => {
  const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.slice(`--${name}=`.length) : undefined;
};
const talker = flag("talker");
if (talker) callArgs.talker = talker;
const chatroom = flag("chatroom");
if (chatroom) callArgs.chatroom = chatroom;
const limit = flag("limit");
if (limit) callArgs.limit = Number(limit);

const env = { ...process.env, QQFLOW_BASE_URL: BASE };

// Default: spawn the binary's `mcp` subcommand directly. QQFLOW_MCP_COMMAND /
// QQFLOW_MCP_ARGS_JSON let a probe exercise the same launcher DSH will spawn.
const command = process.env.QQFLOW_MCP_COMMAND || EXE;
const commandArgs = process.env.QQFLOW_MCP_ARGS_JSON
  ? JSON.parse(process.env.QQFLOW_MCP_ARGS_JSON)
  : ["mcp"];

const child = spawn(command, commandArgs, { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
let stderrText = "";
child.stderr.on("data", (chunk) => {
  stderrText += chunk.toString("utf8");
});

const pending = new Map();
let nextId = 1;
let rl;
const request = (method, params, timeoutMs = 30000) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`timeout waiting for ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });

const notify = (method, params) => {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
};

const done = (code) => {
  try {
    child.stdin.end();
  } catch {
    /* ignore */
  }
  child.kill();
  rl?.close();
  setTimeout(() => process.exit(code), 150);
};

const main = async () => {
  rl = readline.createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id !== undefined && pending.has(message.id)) {
      const entry = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
      else entry.resolve(message.result);
    }
  });
  child.on("exit", (code) => {
    for (const entry of pending.values()) {
      entry.reject(new Error(`mcp exited ${code}; stderr: ${stderrText.slice(0, 600)}`));
    }
    pending.clear();
  });

  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "qqflow-mcp-probe", version: "1.0.0" },
  });
  notify("notifications/initialized", {});

  const tools = [];
  let cursor;
  do {
    const page = await request("tools/list", cursor ? { cursor } : {});
    tools.push(...(page.tools || []));
    cursor = page.nextCursor;
  } while (cursor);

  const schemaBytes = Buffer.byteLength(JSON.stringify(tools));
  const summary = {
    protocolVersion: init.protocolVersion,
    serverInfo: init.serverInfo,
    instructions: init.instructions,
    toolCount: tools.length,
    schemaBytes,
    tools: tools.map((tool) => ({
      name: tool.name,
      description: (tool.description || "").slice(0, 120),
      readOnly: tool.annotations?.readOnlyHint,
    })),
  };

  const target = toolArg ? toolArg.slice("--tool=".length) : "list_sessions";
  let callResult;
  try {
    callResult = await request("tools/call", { name: target, arguments: callArgs }, 90000);
  } catch (error) {
    callResult = { error: error.message };
  }

  if (asJson) {
    console.log(JSON.stringify({ summary, callResult }, null, 2));
  } else {
    console.log(`protocol: ${summary.protocolVersion}`);
    console.log(`server:   ${JSON.stringify(summary.serverInfo)}`);
    console.log(`instructions: ${summary.instructions || "(none)"}`);
    console.log(`tools: ${summary.toolCount} (schema ${schemaBytes} bytes)`);
    for (const tool of summary.tools) {
      console.log(`  - ${tool.name}${tool.readOnly ? " [read-only]" : ""}: ${tool.description}`);
    }
    if (callResult) {
      console.log(`\ncall ${target}:`);
      const text = JSON.stringify(callResult);
      console.log(text.slice(0, 3000));
    }
  }
  if (stderrText.trim() && !asJson) console.log(`\n[mcp stderr]\n${stderrText.trim().slice(0, 800)}`);
  done(callResult?.error ? 1 : 0);
};

main().catch((error) => {
  console.error("PROBE_ERROR", error.message);
  console.error(`[mcp stderr]\n${stderrText.trim().slice(0, 1200)}`);
  done(1);
});
