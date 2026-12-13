#!/usr/bin/env bash
# Run first in a fresh git worktree: links the main checkout's untracked files into it, so an agent
# there sees the same dependencies, scripts, plan, decisions and task records as the main checkout.
# Links, not copies: the plan and the log stay one file. Never links reference/ or tools/captures/.
#   npm run setup:worktree
set -u
here="$(git rev-parse --show-toplevel)" || exit 2
common="$(git rev-parse --path-format=absolute --git-common-dir)" || exit 2
main="$(dirname "$common")"
if [ "$here" = "$main" ]; then
  echo "setup-worktree: this is the main checkout; nothing to link"
  exit 0
fi

items=(node_modules secrets scripts tasks plan.md plan-brief.md research-notes.md decisions.md notes.md config/forkline.json)
for item in "${items[@]}"; do
  src="$main/$item"
  dst="$here/$item"
  [ -e "$src" ] || continue
  if [ -L "$dst" ]; then continue; fi
  if [ -e "$dst" ]; then
    echo "setup-worktree: $item already exists here, left as it is"
    continue
  fi
  mkdir -p "$(dirname "$dst")"
  ln -s "$src" "$dst"
  echo "linked $item"
done

# Every link must be ignored, or it could be committed.
for item in "${items[@]}"; do
  if [ -L "$here/$item" ] && ! git -C "$here" check-ignore -q "$item"; then
    echo "setup-worktree: $item is not ignored by .gitignore; do not commit it" >&2
    exit 1
  fi
done
echo "setup-worktree: done"
