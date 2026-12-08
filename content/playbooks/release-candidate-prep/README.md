# Prepare a Release Candidate

Execute a bounded release-readiness pass covering versions, migrations, tests, artifacts, documentation and known limitations.

## Purpose

This is a publishable P0 built-in DevRunbook package. It is designed for the `execute` work mode with default autonomy `repair` and risk tier `high`.

## Required context

- Target version: Provide the semantic version or release identifier being prepared.
- Release scope: Describe included features, fixes, migrations and explicit exclusions.

## Completion

- All release gates have evidence.
- Known limitations and rollback notes are published.
- Validation evidence and unresolved limitations are reported honestly.

## Quality status

Editorially reviewed and covered by static structure and determinism fixtures. It is not represented as execution-validated or battle-tested until the platform stores corresponding evidence.
