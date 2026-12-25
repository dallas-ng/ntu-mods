#!/usr/bin/env bash
# Opens, updates or closes the one pull request of a pipeline, after its
# command ran. The branch and the files come from pipelines/registry.json.
#
#   GH_TOKEN=... bash scripts/ci/open-data-pr.sh <pipeline id> <title> <file with the body>
#
# "{diff}" on a line of its own in the body becomes the diff of the files.
set -euo pipefail

id="$1" title="$2" body="$3"
entry=$(jq --arg id "$id" '.pipelines[] | select(.id == $id)' pipelines/registry.json)
name=$(jq -r '.name' <<< "$entry")
branch=$(jq -re '.branch' <<< "$entry")
files=()
while read -r file; do files+=("$file"); done < <(jq -r '.writes[]' <<< "$entry")

number=$(gh pr list --head "$branch" --base main --state open --json number --jq '.[0].number // empty')
git add --all -- "${files[@]}"
if git diff --cached --quiet -- "${files[@]}"; then
  echo "$name: main already has this data."
  if [ -n "$number" ]; then
    gh pr close "$number" --delete-branch --comment "Closed automatically: main already has this data."
  fi
  exit 0
fi
# Leave a pull request that already has this data alone, with any commits
# pushed to it by hand.
if [ -n "$number" ] && git fetch -q --depth=1 origin "$branch" &&
  git diff --cached --quiet FETCH_HEAD -- "${files[@]}"; then
  echo "$name: #$number already has this data."
  exit 0
fi

text=$(mktemp)
while IFS= read -r line || [ -n "$line" ]; do
  if [ "$line" = "{diff}" ]; then
    printf '```diff\n%s\n```\n' "$(git diff --cached -- "${files[@]}")"
  else
    printf '%s\n' "$line"
  fi
done < "$body" > "$text"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git checkout -q -B "$branch"
git commit -q -m "$title" -- "${files[@]}"
git push --force origin "$branch"
if [ -n "$number" ]; then
  gh pr edit "$number" --title "$title" --body-file "$text"
else
  gh pr create --base main --head "$branch" --title "$title" --body-file "$text"
fi
# A push by a scheduled run starts no usable CI run (see data-refresh.yml).
if [ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ]; then
  gh workflow run ci.yml --ref "$branch"
fi
