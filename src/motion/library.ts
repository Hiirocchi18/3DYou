/** The catalogue of body clips, and loading them one by one. */
import { loadPack } from '@/core/load'
import { decodeClip, type Clip, type ClipData } from './clip'
import list from './clips.json'
import stored from './figures.json'
import { restoreFigure, type Figure, type StoredFigure } from './figure'
import { softKnees } from './knees'

export const CLIP_GROUPS = ['Standing', 'Gestures', 'Walking', 'Running', 'Dance', 'Sport', 'Everyday', 'Sitting', 'Play'] as const
export type ClipGroup = (typeof CLIP_GROUPS)[number]

export interface ClipInfo {
  id: string
  label: string
  group: ClipGroup
  /** Seconds. */
  duration: number
  /** Clips that do not loop play once and return to the idle. */
  loop: boolean
  /** A telling moment for thumbnails, in seconds. */
  poster: number
  /** The figure it was made for, the mannequin of Mesh2Motion unless it says otherwise. */
  made?: 'average'
  /** How much sway and small movement is added, 0 to 1. */
  still: number
  /** How far eyes and head follow the viewer, 0 to 1. */
  look: number
  eyes?: 'closed'
  /** Clips that walk on the spot: speed of the ground in leg lengths per second. */
  pace?: number
}

export const CLIPS = list as ClipInfo[]
export const IDLE = 'idle'

const byId = new Map(CLIPS.map((c) => [c.id, c]))
export const clipInfo = (id: string): ClipInfo | undefined => byId.get(id)

const clips = new Map<string, Promise<Clip>>()

/** Downloads and unpacks a clip once. A failed download is forgotten, so the next call tries again. */
export function loadClip(id: string): Promise<Clip> {
  const info = byId.get(id)
  if (!info) return Promise.reject(new Error(`There is no movement called "${id}"`))
  let clip = clips.get(id)
  if (!clip) {
    clip = loadPack<ClipData>(`assets/motion/clip-${id}.pack`).then(decodeClip).then((made) => (info.group === 'Walking' ? softKnees(made, info.made === 'average' ? AVERAGE : MANNEQUIN) : made))
    clip.catch(() => clips.delete(id))
    clips.set(id, clip)
  }
  return clip
}

/** The figure the library clips were made for. */
export const MANNEQUIN: Figure = restoreFigure(stored.mannequin as unknown as StoredFigure)
/** The average body, which the still poses were made for. */
export const AVERAGE: Figure = restoreFigure(stored.average as unknown as StoredFigure)
