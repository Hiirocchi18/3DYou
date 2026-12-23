/**
 * The open document and its history. Everything here is plain data: the studio session watches it and moves
 * the 3D view along, the panels read it and call `edit`.
 *
 * Changes share structure with the document before them, so a section that did not change is the same object
 * and can be compared by reference.
 */
import { create } from 'zustand'
import { newAvatar, type AvatarSpec } from './spec'
import type { Scan, Strands } from './types'

export type Section = Exclude<keyof AvatarSpec, 'version' | 'name' | 'scan'>
export const SECTIONS: readonly Section[] = ['body', 'likeness', 'skin', 'eyes', 'makeup', 'hair', 'outfit', 'motion', 'face', 'scene']

/** How many steps back are kept. */
const STEPS = 200
/** Changes to the same thing that follow each other this quickly are one step, in milliseconds. */
const BURST = 700

export interface Opened {
  id: string
  spec: AvatarSpec
  /** What "back to the photo" returns to. */
  home: AvatarSpec
  scan?: Scan | null
  hair?: Record<string, Strands>
}

export interface AvatarState {
  /** Id of the project, also used for saving. */
  id: string
  spec: AvatarSpec
  home: AvatarSpec
  scan: Scan | null
  /** Hair a person brought along, by style id ("mesh:…"). It stays when undo leaves it behind. */
  hair: Readonly<Record<string, Strands>>
  past: readonly AvatarSpec[]
  future: readonly AvatarSpec[]
  /** The change that is still growing, such as a slider being dragged. */
  open: { key: string; at: number; done: boolean } | null

  load: (project: Opened) => void
  /**
   * Changes the document. Changes with the same key belong to one step until `done`, and for a moment longer.
   * `recipe` returns the sections that are new; returning the same objects changes nothing.
   */
  edit: (key: string, recipe: (spec: AvatarSpec) => Partial<AvatarSpec>, done?: boolean) => void
  undo: () => void
  redo: () => void
  /** Puts sections back to what the photo showed. Without names, everything but the avatar's name. */
  restore: (...sections: Section[]) => void
  addHair: (id: string, strands: Strands) => void
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

export const createAvatarStore = (now: () => number = () => performance.now()) =>
  create<AvatarState>()((set, get) => ({
    id: 'new',
    spec: newAvatar(),
    home: newAvatar(),
    scan: null,
    hair: {},
    past: [],
    future: [],
    open: null,

    load: ({ id, spec, home, scan = null, hair = {} }) => set({ id, spec, home, scan, hair, past: [], future: [], open: null }),

    edit: (key, recipe, done = true) => {
      const { spec, past, open } = get()
      const changes = recipe(spec)
      const at = now()
      const joins = open !== null && open.key === key && (!open.done || at - open.at < BURST)
      const changed = (Object.keys(changes) as (keyof AvatarSpec)[]).some((k) => !same(changes[k], spec[k]))
      if (!changed) {
        // the end of a drag often repeats the last value
        if (joins && done) set({ open: { key, at, done } })
        return
      }
      set({
        spec: { ...spec, ...changes },
        past: joins ? past : [...past.slice(1 - STEPS), spec],
        future: [],
        open: { key, at, done },
      })
    },

    undo: () => {
      const { spec, past, future } = get()
      const before = past.at(-1)
      if (before) set({ spec: before, past: past.slice(0, -1), future: [spec, ...future], open: null })
    },

    redo: () => {
      const { spec, past, future } = get()
      const [next, ...rest] = future
      if (next) set({ spec: next, past: [...past, spec], future: rest, open: null })
    },

    restore: (...sections) => {
      const { edit, home } = get()
      const list = sections.length ? sections : SECTIONS
      edit(`restore ${list.join()}`, (spec) => ({ ...spec, ...Object.fromEntries(list.map((s) => [s, home[s]])) }))
    },

    addHair: (id, strands) => set({ hair: { ...get().hair, [id]: strands } }),
  }))

export const useAvatar = createAvatarStore()

type ObjectSection = Exclude<Section, 'likeness' | 'outfit'>

/** Changes some values of one section, the usual case for a slider. */
export function patch<K extends ObjectSection>(section: K, values: Partial<AvatarSpec[K]>, done = true, key = `${section}.${Object.keys(values).join('.')}`): void {
  useAvatar.getState().edit(key, (spec) => ({ [section]: { ...spec[section], ...values } }) as Partial<AvatarSpec>, done)
}

/** Whether sections differ from the photo, for showing a way back only when there is one. */
export const differs = (spec: AvatarSpec, home: AvatarSpec, ...sections: Section[]): boolean => (sections.length ? sections : SECTIONS).some((s) => !same(spec[s], home[s]))
