# Changelog

All notable changes to `skillcurator` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-02

### Added

- Clean-room Node.js 24+ (`node:sqlite`) curation engine for agent skills and multi-agent team policies.
- Staged `.skillcurator/inbox/` + SQLite ledger + regenerated `INBOX.md` approval queue.
- Strict fail-closed promotion (`promote --approve` / `reject --approve`) separating `active` (`agentskills.io` `SKILL.md` folders), `vault` (zero-context-tax cold edge-case archive), and `policy` (swarm governance rules).
- Secret, credential, and personal-path linter (`lint`), plus token-overlap duplicate detector against existing skills and inbox candidates.
- English Multi-Agent Extraction & Refiner Prompt Pack (`skillcurator prompts [destDir]`).
- Bundled offline `--demo` mode and `stdio` MCP server (`skillcurator mcp` / `skillcurator-mcp`) exposing status, cold-vault search, lint, staging, and index export without bypassing human approval gates.
