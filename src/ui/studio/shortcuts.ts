import { useEffect, useRef } from 'react'
import { patch, useAvatar } from '@/avatar/store'
import type { StudioSession } from '@/studio/session'
import { useSettings } from '@/studio/settings'
import { TABS, useStudio, type Tab } from '@/studio/state'
import type { StudioDialog } from './Studio'

export const SHORTCUTS: { keys: string[]; does: string }[] = [
  { keys: ['Ctrl', 'Z'], does: 'Undo' },
  { keys: ['Ctrl', 'Shift', 'Z'], does: 'Redo' },
  { keys: ['Ctrl', 'S'], does: 'Save the project' },
  { keys: ['1 to 7'], does: 'Go to a tab, Body to Scene' },
  { keys: ['Space'], does: 'Play or pause' },
  { keys: ['C'], does: 'Compare with the photo' },
  { keys: ['P'], does: 'Take a picture' },
  { keys: ['E'], does: 'Export' },
  { keys: ['?'], does: 'This help' },
]

const TYPING = 'input:not([type=range],[type=checkbox],[type=radio],[type=color]), textarea, select, [contenteditable]'
const PRESSED = 'button, a, summary, input, [role=tab]'

export function useShortcuts(options: { session: StudioSession | null; onTab: (tab: Tab) => void; onDialog: (dialog: StudioDialog) => void; blocked: boolean }): void {
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const { session, onTab, onDialog, blocked } = latest.current
      const target = event.target instanceof Element ? event.target : null
      if (blocked || event.defaultPrevented || event.altKey) return
      const key = event.key.toLowerCase()
      const typing = target?.closest(TYPING) !== null && target !== null
      if (event.ctrlKey || event.metaKey) {
        const { undo, redo } = useAvatar.getState()
        if (key === 's') onDialog('save')
        // text fields have an undo of their own
        else if (typing) return
        else if (key === 'z') (event.shiftKey ? redo : undo)()
        else if (key === 'y') redo()
        else return
        event.preventDefault()
        return
      }
      if (typing || !useSettings.getState().shortcuts) return
      const { comparing, posing } = useStudio.getState()
      const tab = TABS[Number(key) - 1]
      if (tab) onTab(tab)
      else if (key === ' ' && !target?.closest(PRESSED)) patch('motion', { playing: !useAvatar.getState().spec.motion.playing })
      else if (key === 'c' && !posing) session?.compare(!comparing)
      else if (key === 'p') onDialog('picture')
      else if (key === 'e') onDialog('export')
      else if (key === '?') onDialog('help')
      else if (key === 'escape' && comparing) session?.compare(false)
      else if (key === 'escape' && posing) useStudio.setState({ posing: false })
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [])
}
