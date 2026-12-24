#!/bin/bash
# faceab.sh out.jpg old new keys... : photo | own colours old, new | studio light old, new (no browser; needs body_<key>.bin and both .bin)
S=/tmp/claude-0/s/339152170138/scratchpad; cd $S/lab; out=$1 a=$2 b=$3; shift 3
OUT=$S/lab/ab_a.png W=${W:-300} ./run.sh facelook.ts $a "$@" & OUT=$S/lab/ab_b.png W=${W:-300} ./run.sh facelook.ts $b "$@"; wait
$S/venv/ort/bin/python -I - $out <<'P'
import sys
from PIL import Image
S='/tmp/claude-0/s/339152170138/scratchpad/lab/'
a,b=Image.open(S+'ab_a.png'),Image.open(S+'ab_b.png'); w=a.width//3; out=Image.new('RGB',(w*5,a.height)); out.paste(a.crop((0,0,w,a.height)),(0,0))
for i,(im,k) in enumerate([(a,1),(b,1),(a,2),(b,2)]): out.paste(im.crop((w*k,0,w*(k+1),a.height)),(w*(i+1),0))
out.save(sys.argv[1],quality=92); print(out.size)
P
