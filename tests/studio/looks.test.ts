import { expect, it } from 'vitest'
import { newAvatar, type AvatarSpec } from '@/avatar/spec'
import { applyLook, LOOKS, wearsLook } from '@/studio/looks'

const start = newAvatar()
/** As an avatar from a photo starts: its own shine. */
const home: AvatarSpec = { ...start, skin: { ...start.skin, source: 'photo', shine: 0.3 } }

it('shows an untouched avatar as it is', () => {
  expect(LOOKS.filter((look) => wearsLook(look, home, home)).map((look) => look.id)).toEqual(['natural'])
})

it('goes back to exactly that from every other look', () => {
  for (const look of LOOKS) {
    const worn = { ...home, ...applyLook(look, home)(home) }
    expect(wearsLook(look, worn, home), look.id).toBe(true)
    expect({ ...worn, ...applyLook(LOOKS[0], home)(worn) }).toEqual(home)
  }
})

it('leaves the tone of the skin alone', () => {
  const tanned = { ...home, skin: { ...home.skin, lightness: -0.4, freckles: 0.5 } }
  for (const look of LOOKS) expect(applyLook(look, home)(tanned).skin).toMatchObject({ lightness: -0.4, freckles: 0.5, source: 'photo' })
})
