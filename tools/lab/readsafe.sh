#!/bin/bash
# readsafe.sh port keys...: reads photos one after the other, each only when enough memory is free, and again when the browser was killed
S=/tmp/claude-0/s/339152170138/scratchpad; port=$1; shift; cd $S
for k in "$@"; do
  for try in 1 2 3; do
    for i in $(seq 1 60); do [ "$(free -m | awk '/^Mem/{print $7}')" -gt 4300 ] && break; sleep 5; done
    echo "$(date -u +%T) $k try $try"; PORT=$port timeout 400 node read.cjs $k 2>&1 | grep -v " ms: \|^ *at \|^$\|node:internal\|Node.js" | cut -c1-300
    [ -s readings/$k.pack ] && break
  done
done
