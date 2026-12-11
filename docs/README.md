# DevRunbook documentation

The numbered documents form the product and implementation specification. The
unnumbered guides describe how to run and operate DevRunbook.

## Operate DevRunbook

- [Operator guide](operator-guide.md): install, upgrade, back up, restore and
  troubleshoot.
- [Implemented deployment](42-implemented-deployment.md)
- [Deployment and Unraid operations](16-deployment-unraid.md)
- [Configuration reference](32-configuration-reference.md)
- [Observability and operations](17-observability-operations.md)
- [First run and instance lifecycle](31-first-run-and-instance-lifecycle.md)

## Product

- [00 Product vision](00-product-vision.md)
- [01 Product requirements](01-product-requirements.md)
- [02 Personas and jobs](02-personas-and-jobs.md)
- [03 Information architecture](03-information-architecture.md)
- [04 UX design system](04-ux-design-system.md)
- [22 Brand, naming and product copy](22-brand-copy.md)
- [30 Screen and state specification](30-screen-state-specification.md)
- [18 Roadmap](18-roadmap.md), [51 Post-audit roadmap](51-post-audit-product-roadmap.md),
  [52 Usability recovery roadmap](52-usability-recovery-roadmap.md) and
  [23 Future expansion](23-future-expansion.md)

## Architecture

- [05 Domain model](05-domain-model.md)
- [06 Technical architecture](06-technical-architecture.md)
- [14 API contract](14-api-contract.md) (machine-readable: `api/openapi.yaml`)
- [27 Database reference](27-database-reference.md) (reference SQL:
  `database/reference-schema.sql`)
- [25 Implementation defaults](25-implementation-defaults.md)
- [40 Bootstrap repository contract](40-bootstrap-repository-contract.md)
- [Decision log](decision-log.md) and the [ADRs](../adr/)

## Playbooks and composition

- [07 Playbook package specification](07-playbook-package-spec.md)
- [08 Prompt composition engine](08-prompt-composition-engine.md)
- [28 Conditions and policy DSL](28-conditions-and-policy-dsl.md)
- [29 Package integrity and canonicalization](29-package-integrity-canonicalization.md)
- [39 Reference composer and golden fixtures](39-reference-composer-and-golden-fixtures.md)
- [12 Quality evaluation](12-quality-evaluation.md)
- [20 Content authoring and governance](20-content-governance.md)
- [21 Seed catalog](21-seed-catalog.md) and
  [36 Seed content delivery](36-seed-content-delivery.md)

## Integrations

- [09 Repository intelligence](09-repository-intelligence.md)
- [10 Gitea integration](10-gitea-integration.md) and the
  [Gitea webhook threat model](52-gitea-webhook-threat-model.md)
- [11 Codex integration](11-codex-integration.md)

## Security

- [13 Security and privacy threat model](13-security-privacy-threat-model.md)
- [26 Authentication and authorization](26-authentication-authorization.md)
- [Security policy](../SECURITY.md)

## Quality and release

- [15 Test strategy](15-test-strategy.md)
- [19 Acceptance criteria](19-acceptance-criteria.md)
- [33 Requirements traceability](33-requirements-traceability.md)
- [34 Risk register](34-risk-register.md)
- [41 Release evidence contract](41-release-evidence-contract.md)

## Reference

- [35 Glossary](35-glossary.md)
- [24 Primary references](24-sources.md)
- [Asset provenance](ASSET_PROVENANCE.md) and
  [screenshot provenance](screenshots/README.md)
