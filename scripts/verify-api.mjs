#!/usr/bin/env node
/**
 * Read-only Anytype API check. Requires Node >= 20.6 for --env-file.
 *
 * Usage:
 *   node --env-file=<home>/.dsh/anytype/mcp.env scripts/verify-api.mjs
 */
const base = process.env.ANYTYPE_API_BASE_URL || "http://127.0.0.1:31009";
const headers = JSON.parse(process.env.OPENAPI_MCP_HEADERS || "{}");

const main = async () => {
  if (!headers.Authorization) {
    console.error("OPENAPI_MCP_HEADERS is missing Authorization; pass --env-file");
    process.exit(1);
  }
  const health = await fetch(`${base}/v2/docs/openapi.json`, { signal: AbortSignal.timeout(15000) });
  console.log(`spec /v2/docs/openapi.json -> ${health.status}`);
  const spaces = await fetch(`${base}/v2/spaces`, {
    headers,
    signal: AbortSignal.timeout(20000),
  });
  console.log(`GET /v2/spaces -> ${spaces.status}`);
  if (spaces.ok) {
    const body = await spaces.json();
    const list = body.data || body.spaces || [];
    console.log(`spaces visible: ${list.length}`);
  } else {
    console.log((await spaces.text()).slice(0, 300));
  }
  const whoami = await fetch(`${base}/v2/auth/whoami`, {
    headers,
    signal: AbortSignal.timeout(20000),
  });
  console.log(`GET /v2/auth/whoami -> ${whoami.status}`);
  if (whoami.ok) {
    const info = await whoami.json();
    const grant = info.grant || info;
    console.log(
      `grant: scoped=${grant.scoped} all_spaces=${grant.all_spaces} permission=${grant.permission} spaces=${(grant.spaces || grant.space_ids || []).length}`,
    );
  }
};

main().catch((error) => {
  console.error("VERIFY_ERROR", error.message);
  process.exit(1);
});
