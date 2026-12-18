---
name: windows-crlf-markdown-fence
description: Cold edge-case fix for GitHub Actions windows-latest core.autocrlf converting Markdown fences to CRLF and breaking literal LF indexOf checks.
tier: vault
author_role: CI Verifier
platform: codex
team: release-qa
tags: [windows, crlf, github-actions]
---

# Normalize CRLF When Slicing Markdown Fences

## Scope and Trigger
Retrieve this cold vault fix when a documentation assertion passes on Linux/macOS runners but fails on Windows CI due to CRLF checkout conversion.

## Guardrails
- Do not rely solely on local LF line endings; normalize in the test helper so any Git `core.autocrlf` configuration stays green.

## Procedure
1. Read the Markdown file as UTF-8 and call `.replaceAll('\r\n', '\n')`.
2. Locate code fences after normalization and compare against CLI `--help` output.

## Verification
- Run the CI test matrix across `ubuntu-latest` and `windows-latest` and confirm exit code `0`.
