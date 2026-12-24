#!/bin/bash
# glasssnap.sh: renews the snapshot "glass" (port 5190) and lets glasslab.ts and glassdebug.ts look inside
S=/tmp/claude-0/s/339152170138/scratchpad; $S/lab/snap.sh glass 5190 | tail -1
sed -i 's|^  const half = halfOf(input, front)$|  const half = halfOf(input, front); (globalThis as any).__half?.(front, half, input)|' $S/snap/glass/src/fit/glasses.ts
sed -i 's|^    if (!glasses) return null$|    ;(globalThis as any).__glasses?.(input, glasses)\n    if (!glasses) return null|' $S/snap/glass/src/scan/build.ts
grep -c "__half" $S/snap/glass/src/fit/glasses.ts; grep -c "__glasses" $S/snap/glass/src/scan/build.ts
