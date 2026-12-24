#!/bin/bash
# faces.sh out.jpg name keys...: photo | avatar in the photo's light | avatar in studio light, one row per person (two browsers at a time)
cd /tmp/claude-0/s/339152170138/scratchpad/build/scan; out=$1; name=$2; shift 2; B=${VIEW:-0.42 0.5 0.36}
printf '%s\n' "$@" | xargs -P 2 -I{} sh -c "for l in photo studio; do timeout 60 node match.cjs $name {} \$l; done > m_{}.log 2>&1"
for k in "$@"; do ../../venv/ort/bin/python zoom.py z_$k.jpg $k $B $name $name@studio; done
../../venv/ort/bin/python - "$out" "$@" <<'P'
import cv2,sys,numpy as np
rows=[cv2.resize(cv2.imread(f'z_{k}.jpg'),(1350,450),interpolation=cv2.INTER_AREA) for k in sys.argv[2:]]
cv2.imwrite(sys.argv[1],np.vstack(rows),[1,90])
P
