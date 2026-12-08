# Repository sanitation status

Operator-specific deployment and validation endpoints in the active state/handoff documentation have been replaced with portable placeholders. Durable application configuration remains environment-driven.

## HISTORY_REWRITE_REQUIRED

Earlier commits contain the original private deployment endpoints in `CURRENT_STATE.md` and `FINAL_HANDOFF.md`. Those blobs remain reachable until a separately approved history rewrite is performed.

Before public review, scan all refs for private infrastructure, credentials, `.env` material, evidence bundles, generated archives and large objects. Review `CURRENT_STATE.md`, `FINAL_HANDOFF.md`, `release-evidence.json` and other operational evidence for public relevance and retention. No history was rewritten during this campaign.

The recommended non-destructive publication approach and the decisions still
requiring owner confirmation are maintained in
[`PUBLICATION_READINESS.md`](PUBLICATION_READINESS.md).
