#!/bin/bash
# allbase.sh name keys...: whole builder for many people, two at a time
cd "$(dirname "$0")"; name=$1; shift
printf '%s\n' "$@" | NAME=$name xargs -P 2 -I{} sh -c './run.sh t40.ts {} > base_{}.log 2>&1; echo "{} done $?" >> base_all.log'
echo "all done" >> base_all.log
