#!/bin/bash
# save.sh "Title" [paths...]: type check, commit and push. Without paths it takes everything, with paths only those files,
# so that several people can save their own part from one checkout. Refuses when the code does not compile (FORCE=1 saves anyway).
S=/tmp/claude-0/s/339152170138/scratchpad; cd /home/user/3DYou || exit 1
title=$1; shift; log=$S/logs/save_$$.log
exec 9> $S/logs/save.lock; flock -w 90 9 || { echo "somebody else is saving, try again"; exit 1; }
npx tsc -p tsconfig.app.json --noEmit > $log 2>&1
if [ -s $log ]; then
  bad=$(cat $log); [ $# -gt 0 ] && bad=$(for p in "$@"; do grep "^$p" $log; done)
  if [ -n "$bad" ] && [ "$FORCE" != 1 ]; then echo "does not compile, not saved:"; echo "$bad" | head -5; rm -f $log; exit 1; fi
fi
rm -f $log
if [ $# -gt 0 ]; then git add -A -- "$@"; else git add -A; fi
git diff --cached --quiet && { echo "nothing to save"; exit 0; }
# a new file that the saved code needs, but that nobody has saved: the type check sees it here, everybody else misses it
for f in $(git ls-files --others --exclude-standard src tests | grep '\.tsx\?$'); do
  name=$(basename "$f" | sed 's/\.tsx\?$//')
  git grep --cached -lE "from '[^']*/$name'" -- src tests > /dev/null && { echo "saves $f as well, the code needs it"; git add -- "$f"; }
done
printf '%s\n\nCo-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>\nClaude-Session: https://claude.ai/code/session_01Bt6HLdvKVUQ6HDqYDvd94R\n' "$title" | git commit -q -F -
for i in 1 2 3 4; do git push -q -u origin claude/modest-faraday-v8rh61 2>&1 | grep -v "set up to track"; [ "${PIPESTATUS[0]}" = 0 ] && break; sleep $((2**i)); done
echo "saved $(git log --oneline -1)"; git status -sb | head -1
