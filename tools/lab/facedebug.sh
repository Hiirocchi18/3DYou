#!/bin/bash
# facedebug.sh: my snapshot "face" with the current code; PLANES=1 skin.ts key then writes planes_<key>.bin of castShadows and stops there
S=/tmp/claude-0/s/339152170138/scratchpad; $S/lab/snap.sh face > /dev/null
python3 - <<'P'
R='/tmp/claude-0/s/339152170138/scratchpad/snap/face/src/bake/'
s=open(R+'shadows.ts').read()
a="  const fields = stack([gain.data,"
assert s.count(a)==1
s=s.replace(a,"""  ;(globalThis as any).ON_PLANES?.({ w, h, step, level: level.data, warm: hues[0].data, rosyraw: hues[1].data, skin: skin.data, drawn: drawn.data, expected: expected.data, shadow, tinted: tinted[0].data, shaded, bare: bare.data, rosy: tinted[1].data, gain: gain.data, base: base.data, smooth: smooth.data, lips: lips.data, brow: drawn.data.map((_, i) => brows(((i % w) + 0.5) * step, (((i / w) | 0) + 0.5) * step)), share: gain.data.map((g, i) => g * level.data[i] + base.data[i]) })
"""+a)
open(R+'shadows.ts','w').write(s)
P
python3 - <<'P'
R='/tmp/claude-0/s/339152170138/scratchpad/snap/face/src/bake/'
s=open(R+'seen.ts').read()
a="    matte[pixel] = luminance(linear[color.data[o]], linear[color.data[o + 1]], linear[color.data[o + 2]])\n"
assert s.count(a)==1
s=s.replace(a,a+"    ;(globalThis as any).ON_TEXEL?.(pixel, at, { photo: [...shown.color.subarray(s, s + 3)].map((v) => linear[v]), lit: [...lit], left: [...left], own: [...rgb], w, isown: own, strands, glare, gap, doubt: doubt.data[pixel], drawn: drawn[pixel] / 255, lip, before, off, pure })\n")
open(R+'seen.ts','w').write(s)
s=open(R+'even.ts').read()
a="    const then = join([0, 1, 2].map((k) => {"
assert s.count(a)==1
s=s.replace(a,"    ;(globalThis as any).ON_EVEN?.(pixel, { now, calm, hairy, strand, mark, usually, wide: wide[i], spot, fold, usual: expected(pixel).map(Math.exp) })\n"+a)
open(R+'even.ts','w').write(s)
P
