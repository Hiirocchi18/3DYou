import { RotateCcw } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'
import { differs, patch, useAvatar, type Section } from '@/avatar/store'
import type { AvatarSpec } from '@/avatar/spec'
import { shapeAtHome, type Tab } from '@/studio/features'
import { Button, TapeSlider } from '@/ui/kit'
import css from './panels.module.css'

/** Heading of a tab, with a way back for its sections when they have changed. */
export function PanelHead({ title, sections, shape, stretch, children }: { title: string; sections?: Section[]; /** Whose sliders of the shape lie on this tab. */ shape?: Tab; stretch?: number; children?: ReactNode }) {
  const changed = useAvatar((s) => (sections !== undefined && differs(s.spec, s.home, ...sections)) || (shape !== undefined && shapeAtHome(s.spec, s.home, shape) !== s.spec.body))
  const restore = () => {
    const { edit, home } = useAvatar.getState()
    edit(`restore ${title}`, (spec) => ({ ...Object.fromEntries((sections ?? []).map((s) => [s, home[s]])), ...(shape && { body: shapeAtHome(spec, home, shape) }) }))
  }
  const hasPhoto = useAvatar((s) => s.scan !== null)
  return (
    <div className={css.head}>
      <h2 style={stretch === undefined ? undefined : ({ fontStretch: `${stretch}%` } as CSSProperties)}>{title}</h2>
      {changed && (
        <Button kind="quiet" icon={RotateCcw} className={css.backTo} onClick={restore}>
          {hasPhoto ? 'Back to the photo' : 'Undo all changes here'}
        </Button>
      )}
      {children}
    </div>
  )
}

type Numeric<T> = { [K in keyof T]-?: T[K] extends number ? K : never }[keyof T] & string
type SliderSection = 'skin' | 'eyes' | 'hair' | 'motion' | 'face' | 'scene'

export const percent = (v: number) => String(Math.round(v * 100))
export const fromPercent = (text: string) => Number.parseFloat(text.replace(',', '.')) / 100

/** A tape for one number of one section, shown from -100 to 100 or 0 to 100. */
export function Tape<K extends SliderSection>({ section, name, label, min = 0, max = 1, hint, ends, disabled }: {
  section: K
  name: Numeric<AvatarSpec[K]>
  label: string
  min?: number
  max?: number
  hint?: string
  ends?: [string, string]
  disabled?: boolean
}) {
  const value = useAvatar((s) => s.spec[section][name] as number)
  const home = useAvatar((s) => s.home[section][name] as number)
  return (
    <TapeSlider
      label={label}
      value={value}
      home={home}
      min={min}
      max={max}
      format={percent}
      parse={fromPercent}
      hint={hint}
      ends={ends}
      disabled={disabled}
      onChange={(v, done) => patch(section, { [name]: v } as Partial<AvatarSpec[K]>, done)}
    />
  )
}
