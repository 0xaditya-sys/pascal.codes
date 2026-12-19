#!/usr/bin/env bash
set -euo pipefail
for actor in "$GITHUB_ACTOR" "$GITHUB_TRIGGERING_ACTOR"; do
  permission=$(gh api "repos/$GITHUB_REPOSITORY/collaborators/$actor/permission" --jq '.permission')
  case "$permission" in
    admin|write|maintain) ;;
    *) echo "A maintainer must start and retry this agent."; exit 1 ;;
  esac
done
