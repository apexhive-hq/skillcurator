# Security Policy

## Scope

`skillcurator` runs locally in the operator's workspace (CLI + optional `stdio` MCP server) using built-in Node.js modules (`node:sqlite`, `node:crypto`, `node:fs`). It makes zero outbound network requests.

## Security Guarantees

1. **Human-gated promotion (fail-closed):** Draft skills staged by agents or via `curator_stage` are confined to `.skillcurator/inbox/`. Active production targets (`skills/`, `vault/`, `policies/`) can only be written via explicit `--approve` review actions, never directly via the MCP server.
2. **Secret and PII redaction linting:** `skillcurator lint` flags credential prefixes, private keys, JWTs, bearer headers, and personal home-directory paths before a candidate can be promoted (`--force-unsanitized` does not exist).
3. **Path-traversal confinement:** Draft slugs and file destinations are strictly canonicalized and bounded inside the configured hub directory (`rejecting ..`, null bytes, and drive/root escapes).

## Reporting a Vulnerability

Please email `apexhive.hq@proton.me` with reproduction details rather than opening a public issue for unpatched security bugs.
