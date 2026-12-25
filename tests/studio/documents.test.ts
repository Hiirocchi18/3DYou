import { expect, it } from 'vitest'
import { differs, useAvatar } from '@/avatar/store'
import { HAIR_STYLES } from '@/hair/styles'
import { clipInfo } from '@/motion'
import { blankAvatar, EXAMPLES, openExample, openProject } from '@/studio/documents'
import { WARDROBE } from '@/wardrobe'

const documents = [['the starting avatar', blankAvatar()] as const, ...EXAMPLES.map((e) => [e.label, e.spec()] as const)]

it.each(documents)('%s wears only what the catalogues offer', (_, spec) => {
  for (const item of spec.outfit) {
    const info = WARDROBE.find((g) => g.id === item.garment)
    expect(info, item.garment).toBeDefined()
    const colours = info!.colours.map((c) => c.id)
    for (const slot of Object.keys(item.colors)) expect(colours, `${item.garment} ${slot}`).toContain(slot)
  }
  expect([...HAIR_STYLES.map((h) => h.id), 'none']).toContain(spec.hair.style)
})

it.each(documents)('%s is fully dressed and stands in a known way', (_, spec) => {
  const slots = spec.outfit.map((item) => WARDROBE.find((g) => g.id === item.garment)?.slot)
  expect(slots.includes('dress') || (slots.includes('top') && slots.includes('bottom'))).toBe(true)
  expect(slots).toContain('shoes')
  expect(clipInfo(spec.motion.clip) !== undefined || spec.motion.clip.startsWith('pose')).toBe(true)
})

it('an example that is opened again knows where it began', async () => {
  openExample('evening')
  const { spec, home } = useAvatar.getState()
  const changed = { ...spec, outfit: spec.outfit.slice(1) }
  await openProject({ id: 'kept', spec: changed, home, scan: null, hair: {}, thumbnail: null })
  expect(useAvatar.getState().home.outfit).toEqual(spec.outfit)
  // a project from before that was kept has nothing to undo
  await openProject({ id: 'older', spec: changed, scan: null, hair: {}, thumbnail: null })
  expect(differs(useAvatar.getState().spec, useAvatar.getState().home)).toBe(false)
})
