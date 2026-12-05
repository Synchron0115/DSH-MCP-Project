# Security

## Secrets

This repository does not contain real credentials. Plugins read secrets from
the user's machine at runtime:

- Anytype API key: `{{DSH_HOME}}/anytype/mcp.env` (or your own env file).
- qqflow API token: Windows Credential Manager.
- QQ database keys: supplied to the local qqflow-server at runtime; never
  committed.

Never open a pull request that adds a token, key, cookie, or real chat data.
The only key-like value in the docs is a synthetic test fixture explicitly
marked as such.

## Reporting

Open a private security advisory on this repository, or an issue that does not
include secrets. Do not paste real chat content into issues.