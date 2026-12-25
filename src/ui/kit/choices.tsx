import type { LucideIcon } from 'lucide-react'
import { Pipette } from 'lucide-react'
import { useId, type CSSProperties, type ReactNode } from 'react'
import css from './kit.module.css'

interface Option<T extends string> {
  value: T
  label: string
  icon?: LucideIcon
}

interface ChoiceProps<T extends string> {
  label: string
  /** Hides the visible label but keeps it for screen readers. */
  quietLabel?: boolean
  value: T | null
  onChange: (value: T) => void
}

const Legend = ({ label, quiet }: { label: string; quiet?: boolean }) => (
  <legend className={quiet ? 'visually-hidden' : css.label} style={quiet ? undefined : { marginBottom: 6 }}>
    {label}
  </legend>
)

export function Segmented<T extends string>({ label, quietLabel, value, options, onChange }: ChoiceProps<T> & { options: Option<T>[] }) {
  const name = useId()
  return (
    <fieldset>
      <Legend label={label} quiet={quietLabel} />
      <div className={css.segmented}>
        {options.map(({ value: v, label: text, icon: Icon }) => (
          <label key={v} className={css.segment}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            {Icon && <Icon aria-hidden />}
            {text}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export interface NamedColour {
  name: string
  hex: string
}

/** Colour choice. Every swatch has a name; the last cell opens the system colour picker. */
export function Swatches({ label, quietLabel, value, colours, none, custom = true, onChange }: {
  label: string
  quietLabel?: boolean
  value: string
  colours: NamedColour[]
  /** A first cell for no colour at all, whose value is empty. */
  none?: { name: string; icon: LucideIcon }
  custom?: boolean
  onChange: (hex: string, done: boolean) => void
}) {
  const name = useId()
  const known = colours.some((c) => c.hex.toLowerCase() === value.toLowerCase())
  return (
    <fieldset>
      <Legend label={label} quiet={quietLabel} />
      <div className={css.swatches}>
        {none && (
          <label className={`${css.swatch} ${css.none}`} title={none.name}>
            <none.icon aria-hidden />
            <input type="radio" name={name} aria-label={none.name} checked={!value} onChange={() => onChange('', true)} />
          </label>
        )}
        {colours.map((c) => (
          <label key={c.hex} className={css.swatch} style={{ '--colour': c.hex } as CSSProperties} title={c.name}>
            <input type="radio" name={name} aria-label={c.name} checked={c.hex.toLowerCase() === value.toLowerCase()} onChange={() => onChange(c.hex, true)} />
          </label>
        ))}
        {custom && (
          <label className={`${css.swatch} ${css.custom}`} style={known ? undefined : { background: value }} title="Pick any colour">
            <Pipette aria-hidden />
            <input
              type="color"
              aria-label={`${label}: pick any colour`}
              value={value || '#808080'}
              ref={(input) => {
                const finish = () => input && onChange(input.value, true)
                input?.addEventListener('change', finish)
                return () => input?.removeEventListener('change', finish)
              }}
              onChange={(e) => onChange(e.target.value, false)}
            />
          </label>
        )}
      </div>
    </fieldset>
  )
}

export interface CardItem<T extends string> {
  value: T
  label: string
  /** Image URL, or any node drawn in the thumbnail. */
  image?: string
  picture?: ReactNode
}

export function Cards<T extends string>({ label, quietLabel, value, items, size = 92, ratio = 1, onChange }: ChoiceProps<T> & { items: CardItem<T>[]; size?: number; ratio?: number }) {
  const name = useId()
  return (
    <fieldset>
      <Legend label={label} quiet={quietLabel} />
      <div className={css.cards} style={{ '--card': `${size}px`, '--card-ratio': ratio } as CSSProperties}>
        {items.map((item) => (
          <label key={item.value} className={css.card}>
            <span className={css.cardImage}>{item.image ? <img src={item.image} alt="" loading="lazy" draggable={false} /> : item.picture}</span>
            <span className={css.cardName}>{item.label}</span>
            <input type="radio" name={name} checked={item.value === value} onChange={() => onChange(item.value)} />
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Toggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={css.toggle}>
      <span className={css.label}>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {hint && <span className={css.hint}>{hint}</span>}
    </label>
  )
}

export function Select<T extends string>({ label, quietLabel, value, options, onChange }: ChoiceProps<T> & { options: { value: T; label: string }[] }) {
  const id = useId()
  return (
    <div className={css.field}>
      <label className={quietLabel ? 'visually-hidden' : css.label} htmlFor={id}>
        {label}
      </label>
      <select id={id} className={css.input} value={value ?? ''} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}
