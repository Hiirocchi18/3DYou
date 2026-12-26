#!/bin/bash
# snapmine.sh name port files...: a snapshot of the last commit with only the given files of the working tree on top (helpers' unfinished edits stay out)
S=/tmp/claude-0/s/339152170138/scratchpad; cd /home/user/3DYou
name=$1 port=$2; shift 2
$S/lab/snap.sh $name $port
for f in $(git diff --name-only HEAD | grep '^src/'); do
  for mine in "$@"; do [ "$f" = "$mine" ] && continue 2; done
  git show HEAD:$f > $S/snap/$name/$f
done
echo "only yours: $*"
