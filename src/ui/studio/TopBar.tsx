import { Camera, Check, Clapperboard, Download, Ellipsis, FolderOpen, Info, LogOut, Redo2, Save, Settings, SquareSplitHorizontal, TriangleAlert, Undo2, type LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useAvatar } from '@/avatar/store'
import { useSaving, type Saver } from '@/studio/autosave'
import { useStudio } from '@/studio/state'
import { Button, IconButton, Spinner } from '@/ui/kit'
import type { StudioDialog } from './Studio'
import css from './studio.module.css'
import { useSession } from './session'

export function TopBar({ saver, onDialog }: { saver: Saver | null; onDialog: (dialog: StudioDialog) => void }) {
  const session = useSession()
  const past = useAvatar((s) => s.past.length)
  const future = useAvatar((s) => s.future.length)
  const { undo, redo } = useAvatar.getState()
  const hasPhoto = useAvatar((s) => s.scan !== null)
  const comparing = useStudio((s) => s.comparing)
  return (
    <header className={css.top}>
      <div className={css.brand}>
        <span className={css.wordmark}>3DYou</span>
        <Name />
      </div>
      <div className={css.actions}>
        <div className={css.group}>
          <IconButton label="Undo" icon={Undo2} disabled={!past} onClick={undo} />
          <IconButton label="Redo" icon={Redo2} disabled={!future} onClick={redo} />
        </div>
        <div className={css.group}>
          {hasPhoto && <IconButton label="Compare with the photo" icon={SquareSplitHorizontal} pressed={comparing} disabled={!session} onClick={() => session?.compare(!comparing)} />}
          <IconButton label="Take a picture" icon={Camera} disabled={!session} onClick={() => onDialog('picture')} />
          <IconButton className={css.wideOnly} label="Record a film" icon={Clapperboard} disabled={!session} onClick={() => onDialog('film')} />
        </div>
        <SaveButton onClick={() => onDialog('save')} ready={saver !== null} />
        <Button kind="primary" icon={Download} disabled={!session} className={css.export} aria-label="Export" onClick={() => onDialog('export')}>
          <span className={css.exportLabel}>Export</span>
        </Button>
        <More onDialog={onDialog} />
      </div>
    </header>
  )
}

/** The name is part of the document. Typing is one step in the history. */
function Name() {
  const name = useAvatar((s) => s.spec.name)
  const [draft, setDraft] = useState<string | null>(null)
  const keep = () => {
    if (draft === null) return
    const next = draft.trim().slice(0, 60)
    setDraft(null)
    if (next && next !== name) useAvatar.getState().edit('name', () => ({ name: next }))
  }
  return (
    <span className={css.name} data-value={draft ?? name}>
      <input
        type="text"
        aria-label="Name of this avatar"
        value={draft ?? name}
        maxLength={60}
        size={1}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setDraft(null)
        }}
      />
    </span>
  )
}

function SaveButton({ ready, onClick }: { ready: boolean; onClick: () => void }) {
  const save = useSaving((s) => s.save)
  const text = { never: 'Save', dirty: 'Save', saving: 'Saving', saved: 'Saved', failed: 'Not saved' }[save.state]
  const Icon: LucideIcon = save.state === 'saved' ? Check : save.state === 'failed' ? TriangleAlert : Save
  return (
    <>
      <button type="button" className={css.save} data-state={save.state} disabled={!ready} onClick={onClick} aria-label={`${text}. Saving and projects`} title="Saving and projects">
        {save.state === 'saving' ? <Spinner /> : <Icon aria-hidden />}
        <span>{text}</span>
      </button>
      <span className="visually-hidden" role="status">{save.state === 'failed' ? `Not saved. ${save.message}` : ''}</span>
    </>
  )
}

const MENU: { id: StudioDialog; label: string; icon: LucideIcon }[] = [
  { id: 'film', label: 'Record a film', icon: Clapperboard },
  { id: 'projects', label: 'Open a project', icon: FolderOpen },
  { id: 'help', label: 'Settings and shortcuts', icon: Settings },
  { id: 'credits', label: 'Credits and licences', icon: Info },
  { id: 'leave', label: 'Start over', icon: LogOut },
]

function More({ onDialog }: { onDialog: (dialog: StudioDialog) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const outside = (e: Event) => {
      if (e.target instanceof Node && !box.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  return (
    <div
      ref={box}
      className={css.more}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        e.stopPropagation()
        setOpen(false)
        box.current?.querySelector('button')?.focus()
      }}
    >
      <IconButton label="More" icon={Ellipsis} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} />
      {open && (
        <ul id={id} className={css.menu}>
          {MENU.map(({ id: dialog, label, icon: Icon }) => (
            <li key={dialog}>
              <button
                type="button"
                onClick={() => {
                  // the focus comes back to this button when the dialog closes
                  box.current?.querySelector('button')?.focus()
                  setOpen(false)
                  onDialog(dialog)
                }}
              >
                <Icon aria-hidden />
                {label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
