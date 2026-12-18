import { PACKAGE_NAME, PACKAGE_VERSION } from './constants.js';

/** Canonical CLI help text (must stay 1:1 with the README CLI fence). */
export function helpText(): string {
  return `${PACKAGE_NAME} v${PACKAGE_VERSION} - Human-gated curation, cold edge-case vault, and swarm governance for SKILL.md

Usage:
  skillcurator <command> [options]

Commands:
  init                       Initialize .skillcurator/, skills/, vault/, policies/, and English prompt pack
  stage <file>               Lint and stage a candidate draft into .skillcurator/inbox/
  lint <file>                Validate frontmatter, secrets, personal paths, and duplicate overlap
  promote <slug>             Promote a pending draft into skills/, vault/, or policies/ (requires --approve)
  reject <slug>              Reject and archive a pending draft (requires --approve)
  status                     Show pending inbox queue and curated counts
  search <query>             Search curated active, cold vault, and policy entries on demand
  export                     Generate AGENTS.md summary (active + policies; keeps cold vault out of prompt)
  prompts [destDir]          Export the English extraction, swarm-dispatch, and refiner prompts
  demo                       Run offline sandbox walkthrough with clean fixtures
  mcp                        Start the stdio MCP server

Options:
  --hub <dir>                Hub root directory (default: current directory)
  --tier <tier>              Filter search or override tier on promote (active | vault | policy)
  --approve                  Explicit human sign-off required for promote and reject
  --note <text>              Reviewer audit note recorded in ledger
  --include-pending          Include pending inbox drafts in search results
  --out <file>               Write export output to a file instead of stdout
  --format <fmt>             Output format: human | json (default: human)
  --json                     Shorthand for --format json
  --help, -h                 Show this help
  --version, -v              Show package version
  --demo                     Alias for demo

Examples:
  skillcurator --demo
  skillcurator init --hub ./agent-hub
  skillcurator lint ./examples/docker-cache-fix.md
  skillcurator stage ./examples/docker-cache-fix.md
  skillcurator promote docker-layer-cache-fix --approve
  skillcurator search "crlf windows" --tier vault
  skillcurator export --out AGENTS.md
  skillcurator mcp
`;
}
