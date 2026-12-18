---
name: docker-layer-cache-fix
description: Fix BuildKit pnpm install cache invalidation when lockfiles stay unchanged. Use when Docker builds reinstall node_modules on unrelated code edits.
tier: active
author_role: Build Engineer
platform: claude-code
team: platform-infra
tags: [docker, pnpm, ci]
---

# Fix pnpm Docker Layer Cache Busting

## Scope and Trigger
Use whenever a Dockerfile copies the full repository before installing frozen dependencies.

## Guardrails
- Always keep `--frozen-lockfile` enabled in CI container builds.
- Never commit `.npmrc` credentials into image layers; mount secrets dynamically at build time.

## Procedure
1. Copy `package.json`, `pnpm-lock.yaml`, and workspace manifests before source directories.
2. Run `pnpm fetch --frozen-lockfile` in its own layer.
3. Copy `src/` afterwards and run `pnpm install --offline --frozen-lockfile`.

## Verification
- Edit a source file under `src/`, rebuild the image, and confirm the dependency fetch layer reports `CACHED`.
