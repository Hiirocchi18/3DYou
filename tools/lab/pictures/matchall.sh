#!/bin/bash
# matchall.sh out.jpg part[:height] name keys... : photographs packs from the photo's camera, side by side with the photo
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; out=$1; part=$2; name=$3; shift 3
pids=(); for k in "$@"; do node match.cjs $name $k ${LIGHT:-photo} > m_$k.log 2>&1 & pids+=($!); done
wait "${pids[@]}"; for k in "$@"; do grep -v "GL Driver" m_$k.log; done
../../venv/ort/bin/python match.py $out $part $(for k in "$@"; do echo ${name}_$k; done)
