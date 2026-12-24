#!/bin/bash
# run.sh script keys...: runs a lab script with the project's aliases. ROOT=... takes the code of a snapshot (see snap.sh)
R=${ROOT:-/home/user/3DYou}; cd $R && NODE_PATH=. npx tsx --tsconfig $R/tsconfig.test.json /tmp/claude-0/s/339152170138/scratchpad/lab/"$@"
