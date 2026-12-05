#!/usr/bin/env node
/**
 * Minimal MCP stdio probe for the Anytype MCP server.
 *
 * Speaks newline-delimited JSON-RPC directly so it needs no SDK installation.
 * Lists tools, reports schema size, and can call one read-only tool.
 *
 * Usage:
 *   node scripts/probe-mcp.mjs [--tool=Spaces-list-spaces] [--json]
 */
import { spawn } from "node:child_process";
import readline from "node:readline";

const NODE = process.env.DSH_NODE_EXE ||
  "{{USER_HOME}}/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/node/bin/node.exe";
const ENV_FILE = process.env.ANYTYPE_ENV_FILE || "{{USER_HOME}}/.dsh/anytype/mcp.env";
const CLI = process.env.ANYTYPE_MCP_CLI ||
  "{{WORKSPACE}}/vendor/anytype-mcp-2.0.3/bin/cli.mjs";
const WORKDIR = process.env.ANYTYPE_MCP_CWD || "{{WORKSPACE}}";
const toolArg = process.argv.find((arg) => arg.startsWith("--tool="));
const asJson = process.argv.includes("--json");

const child = spawn(NODE, [`--env-file=${ENV_FILE}`, CLI], {
  cwd: WORKDIR,
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});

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
      entry.reject(new Error(`server exited with code ${code}; stderr: ${stderrText.trim().slice(0, 600)}`));
    }
    pending.clear();
  });

  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "anytype-mcp-probe", version: "1.0.0" },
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
    toolCount: tools.length,
    schemaBytes,
    approxSchemaTokens: Math.round(schemaBytes / 4),
    toolNames: tools.map((tool) => tool.name).sort(),
  };

  let callResult;
  const requested = toolArg ? toolArg.slice("--tool=".length) : summary.toolNames.find((name) => /list-spaces$/.test(name));
  if (requested) {
    try {
      callResult = await request("tools/call", { name: requested, arguments: {} }, 60000);
    } catch (error) {
      callResult = { error: error.message };
    }
  }

  if (asJson) {
    console.log(JSON.stringify({ summary, callResult }, null, 2));
  } else {
    console.log(`protocol: ${summary.protocolVersion}`);
    console.log(`server:   ${JSON.stringify(summary.serverInfo)}`);
    console.log(`tools:    ${summary.toolCount} (schema ${schemaBytes} bytes, ~${summary.approxSchemaTokens} tokens)`);
    console.log("names:");
    for (const name of summary.toolNames) console.log(`  - ${name}`);
    if (callResult) {
      console.log(`\ncall ${requested}:`);
      const text = (callResult.content || [])
        .map((block) => block.text || `[${block.type}]`)
        .join("\n");
      console.log(text.slice(0, 1500));
      if (callResult.isError) console.log("(tool returned isError)");
    }
  }

  const warning = stderrText.trim();
  if (warning && !asJson) console.log(`\n[server stderr]\n${warning.slice(0, 800)}`);
  done(callResult?.error ? 1 : 0);
};

main().catch((error) => {
  console.error("PROBE_ERROR", error.message);
  console.error(`[server stderr]\n${stderrText.trim().slice(0, 1200)}`);
  done(1);
});
