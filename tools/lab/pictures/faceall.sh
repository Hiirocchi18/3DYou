#!/bin/bash
# faceall.sh name keys...: faces in both lights, one browser at a time: z_<key>.jpg = photo | photo light | studio light
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; name=$1; shift; B=${VIEW:-0.42 0.5 0.36}
for k in "$@"; do timeout 240 node match.cjs $name $k photo,studio; ../../venv/ort/bin/python zoom.py z_${name}_$k.jpg $k $B $name $name@studio; echo "$k done"; done
