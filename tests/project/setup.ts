import { wear, type AvatarSpec } from '@/avatar/spec'
import type { Scan, Strands, SurfaceMaps } from '@/avatar/types'
import { averageShape, VERTS } from '@/body/BodyModel'
import { BONE_COUNT } from '@/body/skeleton'
import type { Rgba } from '@/core/image'

export function picture(width: number, height: number, alpha = false): Rgba {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([(i * 7) & 255, (i >> 3) & 255, (i * i) & 255, alpha ? (i * 13) & 255 : 255], i * 4)
  return { width, height, data }
}
const maps = (size: number, alpha = false): SurfaceMaps => ({ color: picture(size, size, alpha), normal: picture(size, size), extra: picture(size / 2, size / 2), ...(alpha && { light: picture(size / 4, size / 4) }) })

export function strands(count = 40, points = 24): Strands {
  const n = count * points
  return {
    count,
    points,
    positions: Float32Array.from({ length: n * 3 }, (_, i) => Math.sin(i) * 0.1 + (i % 3 === 1 ? 1.6 : 0)),
    colors: Uint8Array.from({ length: n * 3 }, (_, i) => i & 255),
    radii: new Float32Array(count).fill(0.00004),
    roots: Uint16Array.from({ length: count * 3 }, (_, i) => i * 3),
  }
}

export function madeUpScan(id = 'scan-1'): Scan {
  const n = 30
  return {
    id,
    photo: picture(60, 80),
    shape: { macros: { ...averageShape().macros, weight: 0.62, age: 0.7 }, details: { shoulders: 0.4, chest: -0.2 } },
    framed: true,
    residual: Float32Array.from({ length: VERTS * 3 }, (_, i) => Math.sin(i * 0.01) * 0.004),
    shade: { eyes: [[0.55, 0.5, 0.45], [0.35, 0.3, 0.25]], mouth: [0.4, 0.42, 0.44], deep: [0.8, 0.7, 0.6], enamel: [0.9, 0.85, 0.8], glints: [{ towards: [0.6, 0, 0.8], power: [2, 1.5, 1] }, null], looks: [picture(8, 8), null] },
    pose: { hip: [0, 1, 0.01], q: Array.from({ length: BONE_COUNT }, (_, i) => [Math.sin(i * 0.1), 0, 0, Math.cos(i * 0.1)]) },
    expression: { mouthSmileLeft: 0.4 },
    gaze: { yaw: 0.1, pitch: -0.05 },
    camera: { width: 60, height: 80, focal: 200, cx: 30, cy: 40, position: [0, 1, 4], rotation: [0, 0, 0, 1] },
    light: Float32Array.from({ length: 27 }, (_, i) => i / 10),
    body: maps(16),
    eyes: { iris: [0.1, 0.05, 0.02], rim: [0.02, 0.01, 0.01], white: [0.6, 0.55, 0.5], lashes: 0.7, pupil: 0.25 },
    tones: { skin: [0.5, 0.3, 0.2], lips: [0.4, 0.2, 0.2], hair: [0.02, 0.02, 0.01], brows: [0.03, 0.02, 0.01] },
    garments: [
      {
        id: 'photo:top', label: 'Shirt', slot: 'top', layer: 10,
        bindIds: Uint16Array.from({ length: n * 3 }, (_, i) => i * 5), bindWeights: new Float32Array(n * 3).fill(1 / 3), offsets: new Float32Array(n * 3).fill(0.003),
        uvs: Float32Array.from({ length: n * 2 }, (_, i) => i / 60), indices: Uint32Array.from({ length: 27 }, (_, i) => i % n),
        bones: new Uint16Array(n * 4).fill(3), weights: Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), maps: maps(8, true), roughness: 0.8, exposed: 1.6,
      },
    ],
    spare: [wear('beanie', { colors: { main: '#334455' } })],
    hair: strands(),
    beard: strands(6, 12),
    notes: ['feet-hidden', 'hat'],
  }
}

/** A document in which every value differs from that of a new avatar. */
export function changedSpec(): AvatarSpec {

  return {
    version: 1,
    name: 'Ana Ünal',
    scan: 'scan-1',
    body: { macros: { frame: 0.2, age: 0.6, muscle: 0.7, weight: 0.4, height: 0.3, proportions: 0.6, bust: 0.4, firmness: 0.6, base: [1, 2, 0] }, details: { shoulders: -0.5 } },
    likeness: 0.8,
    skin: { source: 'photo', lightness: 0.1, warmth: -0.2, saturation: 0.3, smooth: 0.4, shine: 0.6, relief: 1.5, blush: 0.1, freckles: 0.2 },
    eyes: { color: '#335577', brightness: 0.6, pupil: 0.4, catchlight: 0.8 },
    makeup: { lips: { color: '#aa0000', amount: 0.5, gloss: 0.6 }, shadow: { color: '#112233', amount: 0.2 }, liner: { color: '#000001', amount: 0.3 }, lashes: 0.9, brows: { color: '#221100', amount: 0.4 } },
    hair: { style: 'mesh:1', kind: 'curly', color: null, tips: '#ff8800', highlights: 0.3, grey: 0.2, length: -0.3, volume: 0.2, curl: 0.4, frizz: 0.1, thickness: -0.4, shine: 0.1, physics: false, beard: 'photo', brows: 'natural' },
    outfit: [wear('photo:top', { ease: 0.2 }), wear('slim-jeans', { fabric: 'twill+tartan', colors: { main: '#1f3d6b' }, adjust: { hem: -0.5 } })],
    motion: { clip: 'walk-relaxed', playing: false, speed: 1.5, hands: { l: 'wave', r: null }, adjust: { head: [0.1, 0, -0.2] }, breathing: 0.2, physics: false },
    face: { expression: { jawOpen: 0.3 }, photo: 0.5, blink: false, gaze: 'ahead' },
    scene: { light: 'golden', turn: 1.2, exposure: -0.5, backdrop: '#ddeeff', depth: 0.7, grain: 0.1, vignette: 0.2 },
  }
}
