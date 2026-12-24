#!/bin/bash
# bodies.sh prefix name keys...: photo | photo light | studio light of the whole body, one picture per person (two browsers at a time)
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; out=$1; name=$2; shift 2
printf '%s\n' "$@" | xargs -P 2 -I{} sh -c "for l in photo studio; do timeout 80 node match.cjs $name {} \$l; done > m_{}.log 2>&1; ../../venv/ort/bin/python three.py ${out}_{}.jpg body 1000 $name {} >> m_{}.log 2>&1; echo {} done"
