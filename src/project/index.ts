/**
 * Saving and opening avatars. A project is the document, the scan behind it and hair a person brought along.
 * Everything stays on this device: in the browser's own storage, or in a .3dyou file.
 */
import type { AvatarSpec } from '@/avatar/spec'
import type { Scan, Strands } from '@/avatar/types'

export interface Project {
  id: string
  spec: AvatarSpec
  scan: Scan | null
  /** Hair made from a person's own mesh, by the style id the document uses for it ("mesh:…"). */
  hair: Record<string, Strands>
  /** Small picture for the list, WebP or PNG. */
  thumbnail: Blob | null
}

export interface ProjectInfo {
  id: string
  name: string
  /** Milliseconds since 1970. */
  saved: number
  bytes: number
  thumbnail: Blob | null
}

export type ProjectFailure = 'not-a-project' | 'newer' | 'damaged' | 'full' | 'blocked' | 'missing'

/** The message is written for the person and says what to do. */
export class ProjectError extends Error {
  constructor(
    readonly code: ProjectFailure,
    message: string,
  ) {
    super(message)
    this.name = 'ProjectError'
  }
}

const later = (): never => {
  throw new ProjectError('blocked', 'Saving is not connected yet.')
}

/** Keeps a project in this browser. Saving again with the same id replaces it; an unchanged scan is not written twice. */
export async function saveLocal(project: Project): Promise<ProjectInfo> {
  void project
  return later()
}

/** Newest first. */
export async function listLocal(): Promise<ProjectInfo[]> {
  return []
}

export async function openLocal(id: string): Promise<Project> {
  void id
  return later()
}

export async function deleteLocal(id: string): Promise<void> {
  void id
  later()
}

/** The whole project as one file for keeping or moving to another device. */
export async function packProject(project: Project): Promise<Blob> {
  void project
  return later()
}

export async function readProject(file: Blob): Promise<Project> {
  void file
  return later()
}
