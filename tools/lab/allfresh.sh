#!/bin/bash
# allfresh.sh name keys...: whole builder with new body fits for many people, JOBS (3) at a time, from the snapshot ROOT
cd "$(dirname "$0")"; name=$1; shift; rm -f base_all_$name.log
printf '%s\n' "$@" | FRESH=1 NAME=$name xargs -P ${JOBS:-3} -I{} sh -c './run.sh t40.ts {} > base_'$name'_{}.log 2>&1; echo "{} done $?" >> base_all_'$name'.log'
echo "all done" >> base_all_$name.log
