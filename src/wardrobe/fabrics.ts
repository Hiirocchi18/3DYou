/** The cloths of the wardrobe. `scale` counts repeats of the weave per metre, so threads keep their true size. */
import type { Fabric } from '@/avatar/types'

const make = (id: string, label: string, weave: string, scale: number, look: Partial<Fabric>): Fabric => ({
  id, label, weave, scale, roughness: 0.9, sheen: 0.1, bump: 0.5, metalness: 0, opacity: 1, weight: 1, stiffness: 0.3, ...look,
})

export const FABRICS: readonly Fabric[] = [
  make('jersey', 'Cotton jersey', 'jersey', 620, { roughness: 0.92, sheen: 0.12, bump: 0.35 }),
  make('fleece', 'Sweatshirt fleece', 'jersey', 420, { roughness: 0.95, sheen: 0.3, bump: 0.45, weight: 1.9, stiffness: 0.45 }),
  make('rib', 'Rib knit', 'rib', 290, { roughness: 0.92, sheen: 0.15, bump: 0.8, weight: 1.4 }),
  make('knit', 'Chunky knit', 'knit', 125, { roughness: 0.96, sheen: 0.4, bump: 1, weight: 2.6, stiffness: 0.35 }),
  make('denim', 'Denim', 'denim', 540, { roughness: 0.86, sheen: 0.05, bump: 0.7, weight: 2.6, stiffness: 0.8 }),
  make('twill', 'Cotton twill', 'twill', 700, { roughness: 0.84, sheen: 0.05, bump: 0.45, weight: 1.8, stiffness: 0.6 }),
  make('poplin', 'Cotton poplin', 'plain', 1100, { roughness: 0.8, sheen: 0.06, bump: 0.25, weight: 0.8, stiffness: 0.45 }),
  make('linen', 'Linen', 'linen', 560, { roughness: 0.88, sheen: 0.05, bump: 0.65, weight: 1.1, stiffness: 0.55 }),
  make('wool', 'Wool', 'wool', 480, { roughness: 0.95, sheen: 0.45, bump: 0.5, weight: 2.2, stiffness: 0.5 }),
  make('flannel', 'Brushed flannel', 'twill', 600, { roughness: 0.95, sheen: 0.35, bump: 0.3, weight: 1.3, stiffness: 0.35 }),
  make('satin', 'Satin', 'satin', 1500, { roughness: 0.42, sheen: 0, bump: 0.12, weight: 0.7, stiffness: 0.12 }),
  make('velvet', 'Velvet', 'velvet', 900, { roughness: 0.85, sheen: 1, bump: 0.2, weight: 1.7, stiffness: 0.25 }),
  make('corduroy', 'Corduroy', 'corduroy', 330, { roughness: 0.9, sheen: 0.45, bump: 1, weight: 2.1, stiffness: 0.55 }),
  make('leather', 'Leather', 'leather', 640, { roughness: 0.5, sheen: 0, bump: 0.18, weight: 3, stiffness: 0.9 }),
  make('suede', 'Suede', 'suede', 420, { roughness: 0.97, sheen: 0.35, bump: 0.3, weight: 2.6, stiffness: 0.7 }),
  make('nylon', 'Technical nylon', 'ripstop', 1300, { roughness: 0.48, sheen: 0, bump: 0.3, weight: 0.9, stiffness: 0.5 }),
  make('canvas', 'Canvas', 'plain', 620, { roughness: 0.88, sheen: 0.04, bump: 0.6, weight: 2.2, stiffness: 0.8 }),
  make('sequin', 'Sequins', 'sequin', 190, { roughness: 0.2, metalness: 0.85, sheen: 0, bump: 1, weight: 2.4, stiffness: 0.3 }),
]

/** Trims that people do not choose, but that garments are made of. */
export const TRIMS: readonly Fabric[] = [
  make('metal', 'Metal', 'smooth', 1, { roughness: 0.3, metalness: 1, sheen: 0, bump: 0, weight: 5, stiffness: 1 }),
  make('rubber', 'Rubber', 'rubber', 300, { roughness: 0.72, sheen: 0, bump: 0.25, weight: 4, stiffness: 1 }),
  make('thread', 'Thread', 'thread', 900, { roughness: 0.75, sheen: 0.1, bump: 0.6 }),
  make('plastic', 'Plastic', 'smooth', 1, { roughness: 0.35, sheen: 0, bump: 0, stiffness: 1 }),
  make('acetate', 'Polished acetate', 'smooth', 1, { roughness: 0.16, sheen: 0, bump: 0, stiffness: 1 }),
  make('glass', 'Glass', 'glass', 1, { roughness: 0.04, sheen: 0, bump: 0, opacity: 0.04, stiffness: 1 }),
  make('tinted', 'Tinted glass', 'glass', 1, { roughness: 0.05, sheen: 0, bump: 0, opacity: 0.86, stiffness: 1 }),
]

const all = new Map([...FABRICS, ...TRIMS].map((f) => [f.id, f]))
export const fabric = (id: string): Fabric => all.get(id) ?? FABRICS[0]
