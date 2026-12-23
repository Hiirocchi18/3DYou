import type { ReactNode } from 'react'
import css from './more.module.css'

/** A row of things to choose from that scrolls sideways inside its own box when it does not fit. */
export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <div className={css.chips} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={css.chip} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Six pictures of a movement side by side in one file. They play when pointed at or focused. */
export function Strip({ src, frames = 6 }: { src: string; frames?: number }) {
  return (
    <span className={css.strip} data-strip style={{ aspectRatio: '1' }}>
      <img src={src} alt="" loading="lazy" decoding="async" draggable={false} style={{ width: `${frames * 100}%` }} onError={(e) => (e.currentTarget.hidden = true)} />
    </span>
  )
}

export function Row({ children, between }: { children: ReactNode; between?: boolean }) {
  return <div className={between ? `${css.row} ${css.between}` : css.row}>{children}</div>
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className={css.spinner} role={label ? 'status' : undefined}>
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="33 15" strokeLinecap="round" />
      </svg>
      {label && <span>{label}</span>}
    </span>
  )
}

export function TextField({ label, value, placeholder, hint, error, inputMode, onChange, onBlur }: {
  label: string
  value: string
  placeholder?: string
  hint?: string
  error?: string | null
  inputMode?: 'text' | 'decimal'
  onChange: (value: string) => void
  onBlur?: () => void
}) {
  return (
    <label className={css.text}>
      <span className={css.textLabel}>{label}</span>
      <input type="text" className={css.textInput} value={value} placeholder={placeholder} inputMode={inputMode} autoComplete="off" aria-invalid={error ? true : undefined} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
      {(error || hint) && (
        <span className={css.textHint} data-error={error ? true : undefined} role={error ? 'alert' : undefined}>
          {error || hint}
        </span>
      )}
    </label>
  )
}
