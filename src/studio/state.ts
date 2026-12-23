/** What the studio is doing right now. None of it belongs to the document, and none of it is undone. */
import { create } from 'zustand'
import type { Shot } from '@/render'
import type { Measurements } from '@/body/measure'

/** The pieces of an avatar that load and fail on their own. */
export const PARTS = ['body', 'skin', 'outfit', 'hair', 'motion', 'hands'] as const
export type Part = (typeof PARTS)[number]
export type PartState = { state: 'ready' } | { state: 'busy' } | { state: 'failed'; message: string }

export const TABS = ['body', 'face', 'hair', 'outfit', 'finish', 'move', 'scene'] as const
export type Tab = (typeof TABS)[number]

export interface Message {
  id: number
  tone: 'info' | 'ok' | 'warn'
  text: string
}

export interface StudioState {
  phase: 'loading' | 'ready' | 'failed' | 'lost'
  /** Bytes of the avatar's own files, while loading. */
  bytes: { loaded: number; total: number }
  /** Why the stage could not start. */
  problem: string | null
  parts: Record<Part, PartState>
  measurements: Measurements | null
  tab: Tab
  shot: Shot
  comparing: boolean
  posing: boolean
  filming: boolean
  message: Message | null

  part: (part: Part, state: PartState) => void
  say: (text: string, tone?: Message['tone']) => void
}

const allReady = () => Object.fromEntries(PARTS.map((p) => [p, { state: 'ready' }])) as Record<Part, PartState>
let messages = 0

export const createStudioState = () =>
  create<StudioState>()((set, get) => ({
    phase: 'loading',
    bytes: { loaded: 0, total: 0 },
    problem: null,
    parts: allReady(),
    measurements: null,
    tab: 'body',
    shot: 'full',
    comparing: false,
    posing: false,
    filming: false,
    message: null,

    part: (part, state) => {
      const now = get().parts[part]
      if (now.state === state.state && (state.state !== 'failed' || (now.state === 'failed' && now.message === state.message))) return
      set({ parts: { ...get().parts, [part]: state } })
    },
    say: (text, tone = 'info') => set({ message: { id: ++messages, text, tone } }),
  }))

export type StudioStore = ReturnType<typeof createStudioState>
export const useStudio = createStudioState()

export const freshStudio = (): Partial<StudioState> => ({
  phase: 'loading', bytes: { loaded: 0, total: 0 }, problem: null, parts: allReady(), measurements: null, comparing: false, posing: false, filming: false,
})
