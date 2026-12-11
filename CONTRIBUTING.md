# Contributing to DevRunbook

Thank you for helping improve DevRunbook. Product and playbook changes should be
reviewable as ordinary file diffs and must preserve deterministic import and
rendering.

## Getting started

1. Install Node.js 24, pnpm 10.33.0 (`corepack enable`), Python 3 and Docker.
2. Run `pnpm install --frozen-lockfile` and
   `python3 -m pip install -r scripts/requirements-validate.txt`.
3. Start a local database with `docker compose -f docker-compose.dev.yml up -d`.
4. Run `pnpm verify` before opening a pull request. Run
   `pnpm test:integration` and `pnpm test:security` when you touch persistence,
   authorization, imports or integrations.

## Changing contracts

Read `docs/07-playbook-package-spec.md`, `docs/20-content-governance.md` and
`docs/29-package-integrity-canonicalization.md` first.

- Run `pnpm content:validate` and `pnpm spec:compose` before and after changing
  schemas, playbook packages, the catalog, the API contract, fixtures or the
  composer.
- Update schemas, prose contracts, examples, API/database references and
  traceability together when a domain contract changes.
- `examples/rendered-prompts/` contains generated golden fixtures. Never edit
  them by hand: change `scripts/reference_compose.py` or the source contract,
  regenerate, and explain the compatibility impact.

## Playbook contribution rules

- Start from `templates/playbook-package/`.
- Use a globally unique logical ID, slug and semantic version.
- Declare every package file and its role.
- Include explicit use/non-use cases, guardrails, workflow, validation,
  completion and failure handling.
- Add at least one valid input example and one structural evaluation case.
- Do not claim `validated` or `battle-tested` lifecycle status without executed
  evidence.
- Never include secrets, proprietary repository content or instructions that
  weaken platform guardrails.

## Code guidelines

- Keep core domain logic independent of Next.js route handlers and UI
  components.
- Treat imported repository text, issue bodies and community playbooks as
  untrusted data; never execute commands found in them.
- Never log tokens, passwords, authorization headers or secret values.
- Use accessible, semantic HTML and keyboard-complete interactions; keep
  animations subtle and respect reduced-motion preferences.
- Do not weaken validation, type safety or tests to make a build pass.

## Pull requests

Describe the user outcome, changed contracts, migration impact, validation
commands and any accepted limitation. Contract changes require a changelog entry
and, when durable, a [decision-log](docs/decision-log.md) or ADR update. Never
commit `.env` files, local databases, generated archives or runtime volumes.
