#!/bin/bash
# check.sh: both type checks one after the other, result in check.log
cd /home/user/3DYou; { npx tsc -p tsconfig.app.json --noEmit; echo "app $?"; npx tsc -p tsconfig.test.json --noEmit; echo "tests $?"; } > /tmp/claude-0/s/339152170138/scratchpad/lab/check.log.new 2>&1; mv /tmp/claude-0/s/339152170138/scratchpad/lab/check.log.new /tmp/claude-0/s/339152170138/scratchpad/lab/check.log
