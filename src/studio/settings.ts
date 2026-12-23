/** Preferences of this browser. They say nothing about a person and stay in local storage. */
import { create } from 'zustand'

export interface Settings {
  units: 'metric' | 'imperial'
  autosave: boolean
  theme: 'system' | 'light' | 'dark'
  shortcuts: boolean
}

const KEY = '3dyou-settings'
/** Countries that measure people in feet and inches. */
const imperial = () => typeof navigator !== 'undefined' && /-(US|LR|MM)$/i.test(navigator.language)

function stored(): Partial<Settings> {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return typeof found === 'object' && found !== null ? found : {}
  } catch {
    // storage is blocked or damaged: start with the defaults
    return {}
  }
}

export const useSettings = create<Settings>()(() => ({ units: imperial() ? 'imperial' : 'metric', autosave: true, theme: 'system', shortcuts: true, ...stored() }))

export function changeSettings(change: Partial<Settings>): void {
  useSettings.setState(change)
  try {
    localStorage.setItem(KEY, JSON.stringify(useSettings.getState()))
  } catch {
    // the choice then lasts until the page is closed
  }
}

export function followTheme(): () => void {
  const apply = ({ theme }: Settings) => {
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }
  apply(useSettings.getState())
  return useSettings.subscribe(apply)
}
