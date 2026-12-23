/** Documents to start from: a dressed avatar, three ready-made looks, a scan, or a saved project. */
import { newAvatar, wear, type AvatarSpec, type Hex } from '@/avatar/spec'
import { useAvatar, type Opened } from '@/avatar/store'
import type { Scan } from '@/avatar/types'
import type { Project } from '@/project'
import { services } from './services'

export const newId = (): string => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)

/** Someone who asked for less movement gets an avatar that stands still. */
function calm(spec: AvatarSpec): AvatarSpec {
  if (typeof matchMedia === 'undefined' || !matchMedia('(prefers-reduced-motion: reduce)').matches) return spec
  return { ...spec, motion: { ...spec.motion, clip: spec.motion.clip === 'photo' ? 'photo' : 'pose-relaxed', playing: false, breathing: 0, physics: false } }
}

/** The avatar people get without a photo. */
export function blankAvatar(): AvatarSpec {
  const spec = newAvatar()
  return {
    ...spec,
    skin: { ...spec.skin, source: 'skin-5' },
    outfit: [wear('crew-socks'), wear('classic-tee', { colors: { main: '#f2efe9' } }), wear('straight-jeans'), wear('leather-sneakers', { colors: { main: '#f2efe9' } })],
  }
}

export interface Example {
  id: string
  label: string
  /** What is worn, for the card. */
  hint: string
  /** Wall, main garment and hair, to draw the card with. */
  colours: [Hex, Hex, Hex]
  spec: () => AvatarSpec
}

const example = (id: string, label: string, hint: string, colours: Example['colours'], change: (spec: AvatarSpec) => AvatarSpec): Example => ({
  id, label, hint, colours, spec: () => ({ ...change(newAvatar()), name: label }),
})

export const EXAMPLES: readonly Example[] = [
  example('weekend', 'Weekend', 'Hoodie, jeans and high-tops', ['#d29a3c', '#4d5a3f', '#1c1412'], (s) => ({
    ...s,
    body: { macros: { ...s.body.macros, frame: 0.85, muscle: 0.58, height: 0.62 }, details: { shoulders: 0.2 } },
    skin: { ...s.skin, source: 'skin-10', shine: 0.4 },
    hair: { ...s.hair, style: 'short-curls', color: '#17100d', highlights: 0.05 },
    outfit: [wear('crew-socks'), wear('hoodie'), wear('straight-jeans'), wear('high-tops', { colors: { main: '#b3322b' } })],
    scene: { ...s.scene, light: 'window', backdrop: 'ochre' },
  })),
  example('evening', 'Evening', 'Suit, tie and dress shoes', ['#24272b', '#8d8880', '#2b2f3a'], (s) => ({
    ...s,
    body: { macros: { ...s.body.macros, frame: 0.95, age: 0.72, weight: 0.6, height: 0.6 }, details: { belly: 0.15 } },
    skin: { ...s.skin, source: 'skin-3', shine: 0.3 },
    hair: { ...s.hair, style: 'side-part', color: '#4b4038', grey: 0.55 },
    outfit: [wear('crew-socks', { colors: { main: '#1d1e21' } }), wear('tailored-trousers'), wear('suit-jacket'), wear('dress-shoes')],
    scene: { ...s.scene, light: 'beauty', backdrop: 'dark', vignette: 0.35 },
  })),
  example('garden', 'Garden', 'Flared dress and canvas shoes', ['#a9b8a1', '#5c1f22', '#3a271b'], (s) => ({
    ...s,
    body: { macros: { ...s.body.macros, frame: 0.1, weight: 0.62, height: 0.52 }, details: {} },
    skin: { ...s.skin, source: 'skin-8', shine: 0.4 },
    hair: { ...s.hair, style: 'long-wavy', color: '#3a2117', highlights: 0.25 },
    outfit: [wear('sundress', { colors: { main: '#e0a93b' } }), wear('high-tops', { colors: { main: '#f2efe9' } })],
    scene: { ...s.scene, light: 'golden', backdrop: 'garden', depth: 0.5 },
  })),
]

const load = (project: Omit<Opened, 'id'> & { id?: string }) => useAvatar.getState().load({ id: newId(), ...project })

export function openBlank(): void {
  const spec = calm(blankAvatar())
  load({ spec, home: spec })
}

export function openExample(id: string): void {
  const spec = calm((EXAMPLES.find((e) => e.id === id) ?? EXAMPLES[0]).spec())
  load({ spec, home: spec })
}

export async function openScan(scan: Scan): Promise<void> {
  const { specFromScan } = await services.scan()
  const spec = calm(specFromScan(scan))
  load({ spec, home: spec, scan })
}

export async function openProject({ id, spec, scan, hair }: Project): Promise<void> {
  const home = scan ? (await services.scan()).specFromScan(scan) : blankAvatar()
  load({ id, spec, home, scan, hair })
}
