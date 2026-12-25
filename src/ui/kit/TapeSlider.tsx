import { useId, useState, type CSSProperties } from 'react'
import { clamp } from '@/core/linalg'
import css from './kit.module.css'

export interface TapeSliderProps {
  label: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  /** The value the photo gave. It is marked on the tape and one click returns to it. */
  home?: number
  /** Turns the stored value into the number people read, and back. */
  format?: (value: number) => string
  parse?: (text: string) => number
  hint?: string
  /** What the two ends of the tape mean. */
  ends?: [string, string]
  disabled?: boolean
  /** Runs while the value changes; done is true once the change is finished. */
  onChange: (value: number, done: boolean) => void
}

const decimals = (step: number) => Math.min(4, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)))

export function TapeSlider({ label, value, min, max, step = 0.01, unit, home, format, parse, hint, ends, disabled, onChange }: TapeSliderProps) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const show = format ?? ((v: number) => v.toFixed(decimals(step)))
  const share = (v: number) => clamp((v - min) / (max - min), 0, 1)
  const shifted = home !== undefined && Math.abs(home - value) > step / 2

  const commitDraft = () => {
    if (draft === null) return
    const typed = parse ? parse(draft) : Number.parseFloat(draft.replace(',', '.'))
    setDraft(null)
    if (Number.isFinite(typed)) onChange(clamp(typed, min, max), true)
  }

  return (
    <div className={css.tape} data-disabled={disabled || undefined}>
      <label className={css.label} htmlFor={id}>
        {label}
      </label>
      <span className={css.tapeValue}>
        <input
          type="text"
          inputMode="decimal"
          aria-label={unit ? `${label}, ${unit}` : `${label}, value`}
          value={draft ?? show(value)}
          disabled={disabled}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitDraft()
            if (e.key === 'Escape') setDraft(null)
          }}
        />
        {unit}
      </span>
      <div className={css.track}>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={unit ? `${show(value)} ${unit}` : show(value)}
          ref={(input) => {
            // React reports every movement; the native change event marks the end of a drag.
            const finish = () => input && onChange(Number(input.value), true)
            input?.addEventListener('change', finish)
            return () => input?.removeEventListener('change', finish)
          }}
          onChange={(e) => onChange(Number(e.target.value), false)}
          onDoubleClick={() => home !== undefined && onChange(home, true)}
        />
        {shifted && (
          <button
            type="button"
            className={css.home}
            style={{ '--home': share(home) } as CSSProperties}
            aria-label={`Put ${label.toLowerCase()} back to ${show(home)}`}
            title={`Back to ${show(home)}`}
            disabled={disabled}
            onClick={() => onChange(home, true)}
          >
            <svg width="10" height="8" viewBox="0 0 10 8" aria-hidden>
              <path d="M5 1 9 7H1Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
      {ends && (
        <span className={css.ends} aria-hidden>
          <span>{ends[0].toLowerCase()}</span>
          <span>{ends[1].toLowerCase()}</span>
        </span>
      )}
      {hint && <span className={css.hint}>{hint}</span>}
    </div>
  )
}
