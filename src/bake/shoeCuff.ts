/**
 * The cuff of trousers on a low shoe. Networks take a turned-up trouser leg for a part of the shoe, and then the trousers end
 * above it. The upper goes on up to them, and from the hem on it is painted as the cloth that the photo shows there.
 */
import { lerp, smoothstep } from '@/core/linalg'
import type { Hem } from './shoeCollar'
import type { Glow } from './shoeLight'
import { heightsIn, type Made, type Slot } from './shoeSheet'
import { completePair, middleOf, type Panel, type Picture } from './shoeSkin'

/** Width of the shadow below the hem, in metres. */
const SHADOW = 0.004

export function paintCuffs(uppers: Picture[], panels: (Panel | null)[], made: (Made | null | undefined)[], glows: (Glow | null)[], slot: Slot, hem: Hem): void {
  const views = panels.map((p) => p?.cuff && { ...p, ...p.cuff, cover: new Float32Array(p.weight.length).fill(1), told: p.cuff.weight })
  const usual = middleOf(views.filter((v) => v !== undefined && v !== null), 0.5)
  if (!usual) return
  const cloths = completePair(views, usual)
  made.forEach((m, side) => {
    if (!m) return
    const heights = heightsIn(m.sheets[0], slot)
    const [{ color }, { color: cloth }, glow] = [uppers[side], cloths[side], glows[side]]
    for (let i = 0; i < heights.length; i++) {
      const way = Math.abs(((i % slot.width) / (slot.width - 1)) * 2 - 1)
      const line = way < 0.5 ? lerp(hem.front, hem.side, smoothstep(0.1, 0.5, way)) : lerp(hem.side, hem.back, smoothstep(0.5, 1, way))
      const share = smoothstep(line - 0.0008, line + 0.0008, heights[i])
      const dark = 1 - 0.5 * smoothstep(line - SHADOW, line, heights[i]) * (1 - share)
      for (let k = 0; k < 3; k++) color[i * 3 + k] = lerp(color[i * 3 + k] * dark, glow ? cloth[i * 3 + k] / Math.exp(glow[k][i]) : cloth[i * 3 + k], share)
    }
  })
}
