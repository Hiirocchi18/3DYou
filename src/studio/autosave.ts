/** Keeps the open avatar in this browser while somebody works on it, and saves on request. */
import { create } from 'zustand'
import type { StoreApi } from 'zustand'
import type { AvatarState } from '@/avatar/store'
import type { Project } from '@/project'
import { newId } from './documents'
import { hairToKeep } from './hairMesh'
import { services } from './services'
import type { StudioSession } from './session'
import { useSettings } from './settings'
import { useStudio } from './state'

export type SaveState = { state: 'never' } | { state: 'dirty' } | { state: 'saving' } | { state: 'saved'; at: number } | { state: 'failed'; message: string }

export const useSaving = create<{ save: SaveState }>()(() => ({ save: { state: 'never' } }))

/** The version in this browser that the open avatar came from. */
let opened: { id: string; at: number } | null = null

/** Call before a project from this browser is opened, so that it does not look unsaved. */
export function openedFromBrowser(id: string, at: number): void {
  opened = { id, at }
}

/** Call after a project was deleted, so that nothing claims it is still there. */
export function deletedFromBrowser(id: string): void {
  if (opened?.id !== id) return
  opened = null
  useSaving.setState({ save: { state: 'never' } })
}

const initial = (id: string): SaveState => (opened?.id === id ? { state: 'saved', at: opened.at } : { state: 'never' })

/** Whether closing the page now would lose something a person made or waited for. An untouched example is neither. */
export const losesWork = (save: SaveState, fromPhoto: boolean): boolean => (save.state === 'never' ? fromPhoto : save.state !== 'saved')

/** Before another project takes the place of the open one. The second attempt goes on when the first could not save. */
export async function keepBefore(saver: Pick<Saver, 'save'> | null, fromPhoto: boolean): Promise<void> {
  const { save } = useSaving.getState()
  if (!saver || !useSettings.getState().autosave || save.state === 'failed' || !losesWork(save, fromPhoto)) return
  if (!(await saver.save())) throw Object.assign(new Error('The avatar on the stage could not be saved. Open the project once more to go on without it.'), { code: 'unsaved' })
}

/** Rest after the last change before anything is written, in milliseconds. */
const QUIET = 1800
/** Pictures for the list of projects are made at most this often. */
const PICTURE_EVERY = 45_000
/** Without a graphics card a picture stops the page for seconds. This many times as long passes before the next one. */
const PICTURE_REST = 60
/** Milliseconds after which a picture counts as slow. Saving never waits for a second one like it. */
const SLOW = 5000

export class Saver {
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<boolean> | null = null
  private picture: { id: string; next: number; slow: boolean; blob: Blob | null } | null = null
  private drawing: Promise<void> | null = null
  private gone = false
  private readonly stop: (() => void)[] = []

  constructor(
    private readonly store: StoreApi<AvatarState>,
    private readonly session: () => StudioSession | null,
  ) {
    useSaving.setState({ save: initial(store.getState().id) })
    this.stop.push(
      store.subscribe((now, before) => {
        if (now.id !== before.id) return useSaving.setState({ save: initial(now.id) })
        if (now.spec === before.spec && now.hair === before.hair) return
        useSaving.setState({ save: { state: 'dirty' } })
        this.plan()
      }),
      useSettings.subscribe((now, before) => {
        if (now.autosave && !before.autosave) this.plan()
        if (!now.autosave) clearTimeout(this.timer)
      }),
    )
  }

  /** Call when the avatar is on the stage. One made from a photo took minutes, so it is kept without waiting for a change. */
  first(): void {
    if (this.store.getState().scan && useSaving.getState().save.state === 'never') this.plan()
  }

  private plan(): void {
    clearTimeout(this.timer)
    if (useSettings.getState().autosave) this.timer = setTimeout(() => void this.save(), QUIET)
  }

  /** Makes a new picture for the list of projects when it is time for one. True when there is one that is not saved yet. */
  private async draw(fresh: boolean): Promise<boolean> {
    const { id } = this.store.getState()
    const old = this.picture
    const session = this.session()
    if (!session || (old?.id === id && !(fresh && !old.slow) && Date.now() <= old.next)) return false
    const from = Date.now()
    const blob = await session.still({ width: 240, height: 320, exposures: old?.slow || session.stage.quality === 'low' ? 1 : 6 }).catch(() => (old?.id === id ? old.blob : null))
    // another avatar came on the stage meanwhile, and may be the one in the picture
    if (this.store.getState().id !== id) return false
    const now = Date.now()
    this.picture = { id, next: now + Math.max(PICTURE_EVERY, (now - from) * PICTURE_REST), slow: now - from > SLOW, blob }
    return blob !== null
  }

  private snapshot(): Project {
    const { id, spec, home, scan, hair } = this.store.getState()
    return { id, spec, home, scan, hair: hairToKeep(hair, spec.hair.style), thumbnail: this.picture?.id === id ? this.picture.blob : null }
  }

  /** The open avatar as a project, with a small picture of it. */
  async project(fresh = false): Promise<Project> {
    await this.draw(fresh)
    return this.snapshot()
  }

  /**
   * True when the newest version is in this browser. The picture for the list follows by itself: it can take a minute
   * without a graphics card, and an avatar that took many minutes must be safe before that.
   */
  async save(fresh = false): Promise<boolean> {
    clearTimeout(this.timer)
    // two writes at the same time could end in the wrong order
    if (this.running) await this.running
    this.running = this.write()
    let done: boolean
    try {
      done = await this.running
    } finally {
      this.running = null
    }
    if (done) {
      this.drawing ??= this.illustrate(fresh).finally(() => (this.drawing = null))
      // somebody who asked for it may leave right after, unless that would take long
      if (fresh && !this.picture?.slow) await this.drawing
    }
    return done
  }

  /** Adds a new picture to what was just saved. When there are newer changes, their saving takes it along. */
  private async illustrate(fresh: boolean): Promise<void> {
    if (!(await this.draw(fresh))) return
    if (this.running) await this.running
    if (this.gone || useSaving.getState().save.state !== 'saved') return
    this.running = this.write(true)
    try {
      await this.running
    } finally {
      this.running = null
    }
  }

  private async write(quiet = false): Promise<boolean> {
    if (!quiet) useSaving.setState({ save: { state: 'saving' } })
    try {
      const { saveLocal, lastSaved } = await services.project()
      const { id } = this.store.getState()
      if (opened?.id === id && ((await lastSaved(id)) ?? 0) > opened.at) this.part()
      const { spec } = this.store.getState()
      const { saved } = await saveLocal(this.snapshot())
      opened = { id: this.store.getState().id, at: saved }
      useSaving.setState({ save: this.store.getState().spec === spec ? { state: 'saved', at: saved } : { state: 'dirty' } })
      return true
    } catch (error) {
      useSaving.setState({ save: { state: 'failed', message: error instanceof Error ? error.message : 'The project could not be saved in this browser.' } })
      return false
    }
  }

  /** The same project was changed in another tab. Neither version may erase the other, so this one goes on under its own name. */
  private part(): void {
    const { spec } = this.store.getState()
    const name = `${spec.name.slice(0, 56)} 2`
    this.store.setState({ id: newId(), spec: { ...spec, name } })
    useSaving.setState({ save: { state: 'saving' } })
    useStudio.getState().say(`This project was changed in another tab too. This version is now saved as “${name}”.`, 'warn')
  }

  dispose(): void {
    this.gone = true
    clearTimeout(this.timer)
    for (const stop of this.stop) stop()
  }
}
