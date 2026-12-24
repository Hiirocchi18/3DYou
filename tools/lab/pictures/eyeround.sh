#!/bin/bash
# eyeround.sh name keys...: eyes of several people in both lights, one browser at a time
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; n=$1; shift; : > eyeround_$n.log
for k in "$@"; do timeout 170 node near.cjs $n $k ${WHAT:-eyes} photo,studio > near_${n}_$k.log 2>&1; echo "$k $?" >> eyeround_$n.log; done; echo "all done" >> eyeround_$n.log
