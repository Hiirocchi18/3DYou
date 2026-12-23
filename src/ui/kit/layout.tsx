import { ChevronDown, CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { useLayoutEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { IconButton } from './Button'
import css from './kit.module.css'

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className={css.section} aria-labelledby={id}>
      <div className={css.sectionHead}>
        <h3 id={id}>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

export function Disclosure({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className={css.disclosure} open={open}>
      <summary>
        {title}
        <ChevronDown aria-hidden />
      </summary>
      <div className={css.disclosureBody}>{children}</div>
    </details>
  )
}

export function Notice({ tone = 'info', action, children }: { tone?: 'info' | 'warn' | 'ok'; action?: ReactNode; children: ReactNode }) {
  const Icon = tone === 'warn' ? TriangleAlert : tone === 'ok' ? CircleCheck : Info
  return (
    <div className={css.notice} data-tone={tone}>
      <Icon aria-hidden />
      <div>{children}</div>
      {action}
    </div>
  )
}

/** A label like the ones on new clothes. Used for the upload card, garment details and dialogs. */
export function SwingTag({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`${css.tagShadow} ${className}`}>
      <div className={css.tag}>
        <span className={css.hole} aria-hidden />
        {children}
      </div>
    </div>
  )
}

export function Dialog({ title, open, onClose, actions, children }: { title: string; open: boolean; onClose: () => void; actions?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const wanted = useRef(open)
  // before the element leaves the page, so that the focus can go back to where it was
  useLayoutEffect(() => {
    const dialog = ref.current
    wanted.current = open
    if (!open || !dialog) return
    dialog.showModal()
    return () => {
      wanted.current = false
      dialog.close()
    }
  }, [open])
  return (
    <dialog
      ref={ref}
      className={css.dialog}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      // some browsers close it by force; closing it from here is no news
      onClose={() => wanted.current && !ref.current?.open && onClose()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      {open && (
        <SwingTag>
          <div className={css.dialogClose}>
            <IconButton label="Close" icon={X} onClick={onClose} />
          </div>
          <div className={css.dialogFrame}>
            <div className={css.dialogBody}>
              <h2 id={id}>{title}</h2>
              {children}
            </div>
            {actions && <div className={css.dialogActions}>{actions}</div>}
          </div>
        </SwingTag>
      )}
    </dialog>
  )
}

/** Progress drawn as a tape being pulled out. */
export function TapeProgress({ value, label }: { value: number; label: string }) {
  return <div className={css.progress} style={{ '--value': value } as CSSProperties} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} />
}
