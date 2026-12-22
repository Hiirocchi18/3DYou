/** Turns the avatar on the stage into files for other programs. */
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan } from '@/avatar/types'
import type { HairView } from '@/hair'
import type { AvatarView, Stage } from '@/render'

export interface ExportSource {
  stage: Stage
  view: AvatarView
  hair: HairView | null
  spec: AvatarSpec
  scan: Scan | null
}

export interface ModelOptions {
  /** Clip ids to bake in. The current pose is always part of the file. */
  clips: string[]
  /** Morph targets for the 52 face units. */
  face: boolean
  hair: boolean
  /** Longest side of textures in pixels. */
  texture: 1024 | 2048 | 4096
}

export interface ExportFormat {
  id: string
  label: string
  /** Where the file can be used, in plain words. */
  hint: string
  extension: string
  kind: 'model' | 'hair' | 'image' | 'video'
  run: (source: ExportSource, options: ModelOptions, onProgress?: (share: number) => void, signal?: AbortSignal) => Promise<Blob>
}

/** What the export dialog offers besides pictures and films, which come from the stage itself. */
export const FORMATS: ExportFormat[] = []

/** Offers a file for saving under a clean name. */
export function download(blob: Blob, name: string, extension: string): void {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').replace(/\s+/g, '-') || 'avatar'}.${extension}` })
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
