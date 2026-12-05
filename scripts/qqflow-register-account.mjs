#!/usr/bin/env node
/**
 * Register a QQ account with a running qqflow-server without echoing secrets.
 *
 * Input: a JSON file with { "qq": "...", "db_path": "...", "key": "<16-byte key>",
 *        "base_url": "http://127.0.0.1:5032" }  (base_url optional)
 * Token: QQFLOW_TOKEN env var, else `qqflow-server token` (OS credential store).
 *
 * Usage:
 *   node scripts/qqflow-register-account.mjs <account.json>
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const EXE =
  process.env.QQFLOW_SERVER_EXE ||
  "{{WORKSPACE}}/vendor/qqflow-server-0.11.1/target/release/qqflow-server.exe";

const configPath = process.argv[2];
if (!configPath) {
  console.error("usage: node scripts/qqflow-register-account.mjs <account.json>");
  process.exit(2);
}

const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
const baseUrl = (config.base_url || process.env.QQFLOW_BASE_URL || "http://127.0.0.1:5032").replace(/\/+$/, "");

let token = process.env.QQFLOW_TOKEN?.trim();
if (!token) {
  token = execFileSync(EXE, ["token"], { encoding: "utf8" }).trim();
}
if (!token) {
  console.error("no API token available (set QQFLOW_TOKEN or start the server once)");
  process.exit(1);
}

const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

async function main() {
  const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(10000) });
  if (!health.ok) throw new Error(`server not healthy: ${health.status}`);

  const body = JSON.stringify({ qq: config.qq, key: config.key, db_path: config.db_path });
  const register = await fetch(`${baseUrl}/api/v1/accounts`, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(30000),
  });
  const registered = await register.json().catch(() => ({}));
  if (!register.ok) {
    throw new Error(`registration failed ${register.status}: ${JSON.stringify(registered).slice(0, 300)}`);
  }
  console.log(`register: state=${registered.state} qq=${registered.qq ?? "?"}`);

  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const response = await fetch(`${baseUrl}/api/v1/accounts`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`accounts failed ${response.status}`);
    const data = await response.json();
    const account = (data.accounts || []).find((a) => a.qq === config.qq);
    console.log(`state=${account?.state ?? "missing"} messages=${account?.message_count ?? "?"}`);
    if (account?.state === "ready") return;
    if (account?.state === "error") {
      throw new Error(`account error: ${account.error ?? "unknown"}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("timed out waiting for state=ready");
}

main().catch((error) => {
  console.error("REGISTER_ERROR", error.message);
  process.exit(1);
});
