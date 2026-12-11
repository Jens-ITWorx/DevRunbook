#!/usr/bin/env bash

set -euo pipefail

if [ "$#" -ne 1 ]; then
  echo "Usage: $0 OUTPUT_DIRECTORY" >&2
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUTPUT_DIR="$1"

if [ -e "$OUTPUT_DIR" ]; then
  echo "Output path already exists: $OUTPUT_DIR" >&2
  exit 1
fi
if ! git -C "$ROOT_DIR" -c core.fileMode=false diff --ignore-space-at-eol --quiet \
  || ! git -C "$ROOT_DIR" -c core.fileMode=false diff --cached --quiet; then
  echo "Commit or stash repository changes before creating a public export." >&2
  exit 1
fi

mkdir -p "$OUTPUT_DIR"
git -C "$ROOT_DIR" archive --format=tar HEAD | tar -xf - -C "$OUTPUT_DIR"

# Local assistant instructions and agent state never belong in public source.
for agent_path in AGENTS.md AGENTS.override.md CLAUDE.md CLAUDE.local.md GEMINI.md \
  .claude .codex .cursor; do
  if [ -e "$OUTPUT_DIR/$agent_path" ]; then
    echo "Agent-specific file found in public export: $agent_path" >&2
    exit 1
  fi
done

for forbidden in \
  '.env' '*.pem' '*.key' '*.p12' '*.pfx' '*.db' '*.sqlite' '*.sqlite3' \
  'secret.key' 'id_rsa' 'id_ed25519'; do
  if find "$OUTPUT_DIR" -type f -name "$forbidden" -print -quit | grep -q .; then
    echo "Forbidden file found in public export: $forbidden" >&2
    exit 1
  fi
done

# Operator-specific markers (hostnames, LAN addresses, account names) live in an
# untracked, newline-separated pattern file so they are never published here.
DENY_FILE="${PUBLIC_EXPORT_DENYLIST:-$ROOT_DIR/.public-export-deny}"
if [ -f "$DENY_FILE" ]; then
  if grep -RIlE --exclude='export-public-source.sh' -f "$DENY_FILE" "$OUTPUT_DIR" >/dev/null; then
    echo "Private deployment marker found in public export." >&2
    exit 1
  fi
else
  echo "Warning: no marker denylist at $DENY_FILE; private marker scan skipped." >&2
fi
if grep -RIlE --exclude='export-public-source.sh' '[A-Z]:\\Users\\[A-Za-z]' "$OUTPUT_DIR" >/dev/null; then
  echo "Local Windows user path found in public export." >&2
  exit 1
fi
if find "$OUTPUT_DIR" -type f -size +10M -print -quit | grep -q .; then
  echo "Unexpected file larger than 10 MiB found in public export." >&2
  exit 1
fi

git -C "$OUTPUT_DIR" init -q
git -C "$OUTPUT_DIR" add .
git -C "$OUTPUT_DIR" -c user.name='DevRunbook release export' \
  -c user.email='release-export@invalid.example' \
  commit -q -m "Publish DevRunbook source"

(
  cd "$OUTPUT_DIR"
  git ls-files -z | sort -z | xargs -0 sha256sum > PUBLIC-SOURCE-MANIFEST.sha256
)
git -C "$OUTPUT_DIR" add PUBLIC-SOURCE-MANIFEST.sha256
git -C "$OUTPUT_DIR" -c user.name='DevRunbook release export' \
  -c user.email='release-export@invalid.example' \
  commit -q --amend --no-edit
git -C "$OUTPUT_DIR" tag public-release-baseline

echo "Public source export created at $OUTPUT_DIR"
echo "Commit: $(git -C "$OUTPUT_DIR" rev-parse HEAD)"
