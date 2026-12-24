/** One-tap finishes: skin, light on the skin, and make-up together. They keep the skin tone. */
import type { AvatarSpec, MakeupSpec, SkinSpec } from '@/avatar/spec'

export interface Look {
  id: string
  label: string
  hint: string
  skin: Pick<SkinSpec, 'smooth' | 'shine' | 'relief' | 'blush'>
  makeup: MakeupSpec
}

const bare: MakeupSpec = {
  lips: { color: '#a8433f', amount: 0, gloss: 0.3 }, shadow: { color: '#7a5a4a', amount: 0 }, liner: { color: '#1a1412', amount: 0 }, lashes: 0.5, brows: { color: null, amount: 0 },
}

export const LOOKS: readonly Look[] = [
  { id: 'natural', label: 'As it is', hint: 'Every pore', skin: { smooth: 0, shine: 0.35, relief: 1, blush: 0 }, makeup: bare },
  { id: 'fresh', label: 'Fresh', hint: 'Rested, a little colour', skin: { smooth: 0.3, shine: 0.45, relief: 0.85, blush: 0.25 }, makeup: { ...bare, lips: { color: '#b5736a', amount: 0.15, gloss: 0.45 }, lashes: 0.6 } },
  { id: 'dewy', label: 'Dewy', hint: 'Moist, glowing skin', skin: { smooth: 0.4, shine: 0.85, relief: 0.8, blush: 0.3 }, makeup: { ...bare, lips: { color: '#b5736a', amount: 0.25, gloss: 0.85 }, lashes: 0.6 } },
  { id: 'matte', label: 'Matte', hint: 'No shine, for flash', skin: { smooth: 0.35, shine: 0.08, relief: 0.8, blush: 0.05 }, makeup: { ...bare, lips: { ...bare.lips, gloss: 0.05 } } },
  { id: 'portrait', label: 'Portrait', hint: 'Even, clear eyes', skin: { smooth: 0.6, shine: 0.38, relief: 0.7, blush: 0.2 }, makeup: { ...bare, lips: { color: '#a8674f', amount: 0.25, gloss: 0.4 }, shadow: { color: '#7a5a4a', amount: 0.15 }, lashes: 0.7, brows: { color: null, amount: 0.25 } } },
  { id: 'evening', label: 'Evening', hint: 'Dark eyes, red lips', skin: { smooth: 0.6, shine: 0.42, relief: 0.7, blush: 0.35 }, makeup: { lips: { color: '#b01c26', amount: 0.85, gloss: 0.4 }, shadow: { color: '#3b3a40', amount: 0.55 }, liner: { color: '#1a1412', amount: 0.85 }, lashes: 0.95, brows: { color: null, amount: 0.4 } } },
]

/** "As it is" means as this avatar came: its own skin from the photo, and no make-up it did not have. */
const own = (look: Look, home: AvatarSpec): Pick<Look, 'skin' | 'makeup'> => {
  if (look.id !== 'natural') return look
  const { smooth, shine, relief, blush } = home.skin
  return { skin: { smooth, shine, relief, blush }, makeup: home.makeup }
}

export const applyLook = (look: Look, home: AvatarSpec) => ({ skin }: AvatarSpec): Partial<AvatarSpec> => {
  const { skin: on, makeup } = own(look, home)
  return { skin: { ...skin, ...on }, makeup }
}

export const wearsLook = (look: Look, { skin, makeup }: AvatarSpec, home: AvatarSpec): boolean => {
  const { skin: on, makeup: painted } = own(look, home)
  return (Object.keys(on) as (keyof Look['skin'])[]).every((k) => Math.abs(skin[k] - on[k]) < 0.005) && JSON.stringify(makeup) === JSON.stringify(painted)
}
