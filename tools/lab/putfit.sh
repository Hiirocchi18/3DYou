S=/tmp/claude-0/s/339152170138/scratchpad; cp /home/user/3DYou/src/fit/{body,start,human}.ts $S/snap/lead/src/fit/; cd $S/snap/lead && python3 - <<'P'
p='src/fit/body.ts'; s=open(p).read()
s=s.replace("    onRound(index, plan.length)\n","    onRound(index, plan.length)\n    ;(globalThis as any).trace?.(human.evaluate(x), index)\n",1)
s=s.replace("  const state = human.evaluate(x)\n  return {","  const state = human.evaluate(x)\n  ;(globalThis as any).trace?.(state, 'end')\n  return {",1)
open(p,'w').write(s)
P
