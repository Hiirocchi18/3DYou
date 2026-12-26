"""probe.py: copies src into the lead's own debug copy (snap/leadprobe) and adds prints and pictures of what the garment finder decides"""
import shutil,sys
R='/home/user/3DYou'; P='/tmp/claude-0/s/339152170138/scratchpad/snap/leadprobe'
shutil.rmtree(P+'/src'); shutil.copytree(R+'/src',P+'/src')
def patch(f,pairs):
    p=P+'/'+f; s=open(p).read()
    for a,b in pairs:
        if s.count(a)!=1: print('NOT PATCHED',f,s.count(a),a[:80]); continue
        s=s.replace(a,b)
    open(p,'w').write(s)
patch('src/fit/garments.ts',[
 ("  let dress = false\n  let legwear = false\n","""  let dress = false
  let legwear = false
  console.log('  hem', hem.toFixed(3), 'crotch', crotch.toFixed(3), 'chest', chest.toFixed(3), 'lowestHere', lowestHere.toFixed(3), 'shin', shin.toFixed(3), 'unseen', across.unseen.toFixed(3), 'skirt', skirt, 'sides', sides?.length, 'beneath', beneath?.from.toFixed(3), beneath?.hem.toFixed(3), 'coated', coated)
"""),
 ("  const outer = dress || legwear ? null","""  console.log('  dress', dress, 'legwear', legwear, 'counts', [0, 1, 2, 3].map((g) => best.reduce((n, v) => n + (v === g ? 1 : 0), 0)).join('/'))
  { const out = new Uint8Array(size * size * 3).fill(102), tint: any = { [TOP]: [200, 40, 40], [BOTTOM]: [40, 80, 200], [SHOES]: [40, 160, 60], [LEGS]: [220, 160, 40] }
    for (let i = 0; i < size * size; i++) if (part[i] >= 0) for (let k = 0; k < 3; k++) out[i * 3 + k] = part[i] === 3 ? 255 : part[i] === 4 ? 204 : 153
    pixels.forEach((i, k) => { const c = tint[best[k]] ?? [200, 0, 200]; for (let q = 0; q < 3; q++) out[i * 3 + q] = c[q] * (part[i] === 3 ? 1 : part[i] === 4 ? 0.8 : part[i] < 0 ? 0.4 : 0.6) })
    ;(globalThis as any).dumpLabel?.(out, size) }
  const outer = dress || legwear ? null"""),
])
patch('src/fit/garments.ts',[("    if (holes <= 3 && drop < 0.4) {","    if (leaves) console.log('   row', y, 'level', level.toFixed(3), 'legs', legs, 'width', right - left, 'holes', holes, 'drop', drop.toFixed(2), 'missed', missed.toFixed(3))\n    if (holes <= 3 && drop < 0.4) {")])
patch('src/bake/shoeLight.ts',[("  const over = Math.max(0,","  console.log('SHOE main', main.color.map((v) => v.toFixed(2)).join('/'), 'more', more.map((v) => v.toFixed(2)).join('/'))\n  const over = Math.max(0,")])
patch('src/bake/whites.ts',[("  const table = Uint8ClampedArray.from(linear, (v) => toByte(v * gain))\n","  console.log('UNDER', garment.id, 'exposure', exposure.toFixed(2), 'bright', bright.toFixed(2), 'median', levels[levels.length >> 1].toFixed(2), 'gain', gain.toFixed(2))\n  const table = Uint8ClampedArray.from(linear, (v) => toByte(v * gain))\n")])

patch('src/fit/layers.ts',[
 ("  if (Math.hypot(own[1] - above[1], own[2] - above[2]) > DYED) return false\n","  console.log('  JACKET lower', lower.length, own.map((v) => v.toFixed(0)).join('/'), 'sleeves', sleeves.length, above.map((v) => v.toFixed(0)).join('/'))\n  if (Math.hypot(own[1] - above[1], own[2] - above[2]) > DYED) return false\n"),
 ("    const [left, right] = [usual(band.slice(from, end)), usual(band.slice(-end, band.length - from))]\n","    const [left, right] = [usual(band.slice(from, end)), usual(band.slice(-end, band.length - from))]\n    { const inner = band.flatMap((i, at) => (Math.min(...[left, right].map((side) => apart(side, lab.subarray(i * 3, i * 3 + 3)))) > UNLIKE ? [at / band.length] : [])); console.log('   band', bands.indexOf(band), 'n', band.length, 'sides', left.map((v) => v.toFixed(0)).join('/'), right.map((v) => v.toFixed(0)).join('/'), 'apart', apart(left, right).toFixed(1), 'inside', (inner.length / band.length).toFixed(2), 'at the edges', (inner.filter((at) => at < SIDE || at > 1 - SIDE).length / Math.max(1, inner.length)).toFixed(2)) }\n"),
])
