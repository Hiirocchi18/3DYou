/**
 * The document keeps the sliders of face and figure in one place, but they lie on two tabs. Each tab takes back only
 * what can be changed on it.
 */
import type { AvatarSpec } from '@/avatar/spec'
import { SLIDER, type SliderGroup } from '@/body/sliders'

export type Tab = 'body' | 'face'
const FACE: ReadonlySet<SliderGroup> = new Set(['head', 'forehead', 'brows', 'eyes', 'nose', 'cheeks', 'mouth', 'chin', 'ears'])

const tabOf = (id: string): Tab => (id in SLIDER && FACE.has(SLIDER[id].group) ? 'face' : 'body')

/** The body with the sliders of one tab back at home. The very same body when none of them has moved. */
export function shapeAtHome({ body }: AvatarSpec, { body: home }: AvatarSpec, tab: Tab): AvatarSpec['body'] {
  const ids = [...new Set([...Object.keys(body.details), ...Object.keys(home.details)])].filter((id) => tabOf(id) === tab && (body.details[id] ?? 0) !== (home.details[id] ?? 0))
  const built = tab === 'face' || JSON.stringify(body.macros) === JSON.stringify(home.macros)
  if (!ids.length && built) return body
  const details = { ...body.details }
  for (const id of ids) {
    const value = home.details[id]
    if (value === undefined) delete details[id]
    else details[id] = value
  }
  return { macros: built ? body.macros : home.macros, details }
}
