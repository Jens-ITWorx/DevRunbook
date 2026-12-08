# DevRunbook

<p align="center"><img src="apps/web/src/app/icon.svg" width="72" alt="DevRunbook icon"></p>
<p align="center"><strong>Turn a development request into a reviewable Run Pack.</strong></p>
<p align="center"><a href="#how-it-works">Workflow</a> · <a href="#quick-start-with-docker-compose">Self-hosting</a> · <a href="docs/operator-guide.md">Operator guide</a></p>

DevRunbook is a self-hosted workspace for preparing tasks for coding agents.
Choose a versioned playbook, apply your repository's rules, and review the
scope and checks before exporting the exact Markdown or a Run Pack.

![DevRunbook library with filters and versioned playbook cards in a demo workspace](docs/screenshots/playbook-library.png)

_The built-in library contains 28 ready-to-use playbooks. Screenshots show the
application running locally with its bundled catalog and a synthetic account._

## How it works

1. **Pick a playbook.** Browse the built-in library or draft a team playbook in Prompt Lab.
2. **Add repository context.** Use a local repository profile or import metadata through the optional read-only Gitea integration.
3. **Review the task.** Check the inputs, protected paths, guardrails and validation requirements. Simple mode guides common tasks, while Expert mode exposes detailed controls.
4. **Export the handoff.** Save an immutable task and export its exact Markdown or a verified Run Pack. You run the task in your own tooling.

![DevRunbook task composer opened on the versioned root-cause bugfix playbook](docs/screenshots/task-composer.png)

_The composer pins a playbook version so you can review the same task inputs
and requirements before handing it off._

The interface supports English and Dutch, keyboard navigation, reduced motion,
light and dark themes, and desktop and mobile layouts.

## Quick start with Docker Compose

Requirements:

- Docker Engine with Docker Compose 2.40 or newer;
- a release checkout of this repository;
- four independently generated secrets.

```sh
cp .env.example .env
chmod 600 .env

openssl rand -hex 24       # POSTGRES_PASSWORD
openssl rand -hex 32       # SESSION_SECRET
openssl rand -base64 32    # INTEGRATION_ENCRYPTION_KEY
openssl rand -hex 24       # BOOTSTRAP_TOKEN
```

Place those values in `.env`, set `PUBLIC_BASE_URL`, then start the stack:

```sh
docker compose -p devrunbook --env-file .env build
docker compose -p devrunbook --env-file .env up -d
docker compose -p devrunbook --env-file .env ps
```

Open `PUBLIC_BASE_URL/setup`, enter the bootstrap token and create the first
owner. The setup route closes after successful initialization. Keep public
registration closed unless you deliberately configure an invitation workflow.

Health endpoints:

```sh
curl --fail http://127.0.0.1:3000/health/live
curl --fail http://127.0.0.1:3000/health/ready
```

For production upgrades, backups, restores, Unraid and reverse-proxy guidance,
read the [operator guide](docs/operator-guide.md). Do not publish PostgreSQL,
mount the Docker socket or weaken the default Gitea network policy. The
reference stack binds its HTTP port to host loopback; terminate public HTTPS at
a maintained reverse proxy on the same host or adjust the binding deliberately.

## Create your first RunPack

After creating the owner account, select a built-in playbook, provide the repository profile and describe one bounded task. Review the composed prompt, assumptions and guardrails before exporting the RunPack. Start with a local profile if you do not need the optional Gitea connector.

DevRunbook produces an instruction package for a human or coding agent. Exporting a package does not execute its commands, modify a repository or establish that the requested work passed validation. Keep the exported package with the evidence produced by the actual execution.

## Local development

DevRunbook requires Node.js 24, pnpm 10.33.0 and Python 3 for the specification
contracts. PostgreSQL is required for integration tests and a complete local
application flow.

```sh
corepack enable
pnpm install --frozen-lockfile
python3 scripts/validate_pack.py
python3 scripts/reference_compose.py --check
pnpm verify
pnpm test:security
```

`pnpm verify` runs formatting, linting, strict type checks, unit tests,
specification/golden-fixture validation and production builds. See
[`docs/15-test-strategy.md`](docs/15-test-strategy.md) for integration,
Playwright, clean-room and release gates.

## Architecture and safety

DevRunbook is a TypeScript modular monolith with separate web and worker roles
and PostgreSQL as its only required data service. Important boundaries include:

- generated runs and published playbook versions are immutable snapshots;
- imported repository text is untrusted evidence, never governing instruction;
- templates and conditions use restricted, non-executable data models;
- archives are bounded, inventoried and verified without unsafe extraction;
- workspace authorization is enforced server-side for every private resource;
- Gitea tokens are encrypted at rest and the first integration is read-only;
- default containers run non-root with read-only roots, dropped capabilities and no Docker socket.

Start with the [product vision](docs/00-product-vision.md),
[technical architecture](docs/06-technical-architecture.md) and
[security threat model](docs/13-security-privacy-threat-model.md). See [the contributor guide](CONTRIBUTING.md) to work on DevRunbook.

## Project status

The implemented release candidate covers the core library, repository profiles,
deterministic composition, exports, read-only Gitea intelligence, Prompt Lab,
operations, localization and accessibility hardening. Detailed evidence is in
[`CURRENT_STATE.md`](CURRENT_STATE.md) and
[`docs/19-acceptance-criteria.md`](docs/19-acceptance-criteria.md).

Direct code execution, forge writes, a public marketplace, billing, Kubernetes
as a required deployment and vector search remain deliberately out of scope.

The application and Unraid icons were created for this project; their source
and licensing are recorded in [the asset notice](docs/ASSET_PROVENANCE.md).

`BUILD_PACK.json`, `FILE_INDEX.txt`, `PACK_MANIFEST.sha256` and the version 1.2
documents describe the historical implementation-contract pack from which the
0.1 application was built. They are not the current application version or a
release manifest. See [publication readiness](docs/PUBLICATION_READINESS.md)
for the remaining owner-controlled launch decisions.

## License and security

DevRunbook is available under the [MIT License](LICENSE). Please report
vulnerabilities through the private channel described in
[`SECURITY.md`](SECURITY.md); do not post tokens, private repository contents or
exploit details in a public issue.
