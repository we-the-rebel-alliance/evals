#!/usr/bin/env bash
# Keep the ref the privacy scan judges, as the master's ruling on issue #42 (D1100) says: a pull request
# reads its own commits and its tree, while a push reads the default branch. The preserved wip branches are
# part of neither.
#
#   scripts/privacy-refs.sh <pull_request|push> <default branch>

set -euo pipefail

event="${1:?usage: scripts/privacy-refs.sh <pull_request|push> <default branch>}"
default="${2:?usage: scripts/privacy-refs.sh <pull_request|push> <default branch>}"

if [ "$event" = "pull_request" ]; then
  # HEAD and refs/remotes/pull/* hold the pull request's commits; no other origin branch is its line.
  git for-each-ref --format='%(refname)' refs/remotes/origin |
    while read -r ref; do
      git update-ref -d "$ref"
    done
else
  # A push reads the default branch alone.
  git for-each-ref --format='%(refname)' refs/remotes/origin |
    while read -r ref; do
      [ "$ref" = "refs/remotes/origin/$default" ] || git update-ref -d "$ref"
    done
  git for-each-ref --format='%(refname)' refs/remotes/pull |
    while read -r ref; do
      git update-ref -d "$ref"
    done
fi
