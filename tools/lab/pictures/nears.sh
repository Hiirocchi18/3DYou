#!/bin/bash
# nears.sh out.jpg name what[,what] lights keys... : enlarged parts of several people, two browsers at a time, then put together
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; out=$1 name=$2 what=$3 lights=$4; shift 4
printf '%s\n' "$@" | EXP=${EXP:-2} xargs -P2 -I{} timeout 170 node near.cjs $name {} $what $lights
/tmp/claude-0/s/339152170138/scratchpad/venv/ort/bin/python near.py $out $what "$@" -- $name; echo DONE
