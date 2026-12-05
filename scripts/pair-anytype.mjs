#!/usr/bin/env node
/**
 * Non-interactive Anytype pairing helper.
 *
 * Starts a v2 auth challenge, waits for a 4-digit code written by the operator
 * to <home>/.dsh/anytype/code.txt, exchanges it for an API key, and stores the
 * result as an env file for the MCP server. The API key is never printed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BASE = process.env.ANYTYPE_API_BASE_URL || "http://127.0.0.1:31009";
const VERSION = process.env.ANYTYPE_API_VERSION || "2025-11-08";
const DATA_DIR = path.join(os.homedir(), ".dsh", "anytype");
const CODE_FILE = path.join(DATA_DIR, "code.txt");
const ENV_FILE = path.join(DATA_DIR, "mcp.env");
const GRANT_FILE = path.join(DATA_DIR, "grant.json");

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.rmSync(CODE_FILE, { force: true });

const jsonHeaders = {
  "Content-Type": "application/json",
  "Anytype-Version": VERSION,
};

async function request(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
  const text = await response.text();
  return { response, text };
}

async function main() {
  const challenge = await request(`${BASE}/v2/auth/challenges`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ app_name: "anytype_mcp_server" }),
  });
  if (!challenge.response.ok) {
    throw new Error(`challenge failed ${challenge.response.status}: ${challenge.text.slice(0, 400)}`);
  }
  const challengeData = JSON.parse(challenge.text);
  const challengeId = challengeData.challenge_id || challengeData.challengeId || challengeData.id;
  if (!challengeId) {
    throw new Error(`challenge response missing id; keys=${Object.keys(challengeData).join(",")}`);
  }
  console.log("CHALLENGE_READY", challengeId);
  console.log("WAITING_FOR_CODE_FILE", CODE_FILE);

  const deadline = Date.now() + 5 * 60 * 1000;
  while (Date.now() < deadline) {
    if (fs.existsSync(CODE_FILE)) {
      const code = fs.readFileSync(CODE_FILE, "utf8").trim();
      if (/^\d{4}$/.test(code)) {
        const result = await request(`${BASE}/v2/auth/api_keys`, {
          method: "POST",
          headers: jsonHeaders,
          body: JSON.stringify({ challenge_id: challengeId, code }),
        });
        if (!result.response.ok) {
          throw new Error(`api key failed ${result.response.status}: ${result.text.slice(0, 400)}`);
        }
        const data = JSON.parse(result.text);
        const apiKey = data.api_key || data.apiKey || data.key;
        if (!apiKey) {
          throw new Error(`api key response missing key; keys=${Object.keys(data).join(",")}`);
        }
        const env = [
          `OPENAPI_MCP_HEADERS='${JSON.stringify({
            Authorization: `Bearer ${apiKey}`,
            "Anytype-Version": VERSION,
          })}'`,
          `ANYTYPE_API_BASE_URL=${BASE}`,
          "",
        ].join("\n");
        fs.writeFileSync(ENV_FILE, env, { mode: 0o600 });
        fs.writeFileSync(GRANT_FILE, JSON.stringify(data.grant ?? null, null, 2), { mode: 0o600 });
        fs.rmSync(CODE_FILE, { force: true });
        console.log("KEY_STORED", ENV_FILE);
        console.log("GRANT", JSON.stringify(data.grant ?? null));
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error("timeout waiting for code file");
}

main().catch((error) => {
  console.error("PAIR_ERROR", error.message);
  process.exit(1);
});
