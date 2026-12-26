#!/bin/bash
# alltests.sh [parts…]: the whole test suite in four parts beside each other (bake fit hair rest), each with one worker, and eslint (lint). Logs: test_<part>.log; the last line of each tells its result
S=/tmp/claude-0/s/339152170138/scratchpad; cd /home/user/3DYou || exit 1
run() { case $1 in rest) dirs="tests/body tests/core tests/export tests/motion tests/photo tests/project tests/render tests/scan tests/studio tests/ui tests/wardrobe";; *) dirs="tests/$1";; esac
  $S/lab/room.sh 1500 nice -n 5 npx vitest run $dirs --maxWorkers 1 --testTimeout 180000 --hookTimeout 180000 > $S/lab/test_$1.log 2>&1; echo "exit $?" >> $S/lab/test_$1.log; }
for part in ${@:-bake fit hair rest lint}; do
  if [ $part = lint ]; then ( $S/lab/room.sh 1500 nice -n 5 npx eslint . > $S/lab/test_lint.log 2>&1; echo "exit $?" >> $S/lab/test_lint.log ) & else run $part & fi
done; wait; echo "all parts done" 
