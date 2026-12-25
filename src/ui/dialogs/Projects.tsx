/** Projects kept in this browser, and opening one from a file. */
import { FolderOpen, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import type { Project, ProjectInfo } from '@/project'
import { deletedFromBrowser, openedFromBrowser } from '@/studio/autosave'
import { services } from '@/studio/services'
import { bytesText, savedText } from '@/ui/format'
import { Button, Dialog, IconButton, Notice, Spinner } from '@/ui/kit'
import { StandingFigure } from '@/ui/start/StandingFigure'
import css from './dialogs.module.css'

const words = (error: unknown, otherwise: string) => (error instanceof Error && 'code' in error ? error.message : otherwise)

function Thumbnail({ blob }: { blob: Blob | null }) {
  const picture = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!blob || !picture.current) return
    const made = URL.createObjectURL(blob)
    picture.current.src = made
    return () => URL.revokeObjectURL(made)
  }, [blob])
  return <span className={css.thumbnail}>{blob ? <img ref={picture} alt="" /> : <StandingFigure className={css.exampleFigure} />}</span>
}

/** Mounted while it is open, so that every visit reads the list again. */
export function Projects(props: Parameters<typeof ProjectList>[0]) {
  return props.open ? <ProjectList {...props} /> : null
}

function ProjectList({ open, onClose, onOpen, current, before, file }: { /** A project file that was dropped on the page, opened at once. */ file?: File | null; open: boolean; onClose: () => void; onOpen: (project: Project) => Promise<void>; current?: string; before?: ReactNode }) {
  const [list, setList] = useState<ProjectInfo[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [asking, setAsking] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const refresh = useCallback(
    () =>
      services
        .project()
        .then((project) => project.listLocal())
        .then(setList)
        .catch((error: unknown) => {
          setList([])
          setProblem(words(error, 'This browser does not allow saved projects here. You can still open a project file.'))
        }),
    [],
  )
  useEffect(() => void refresh(), [refresh])

  const load = async (what: string, get: () => Promise<Project>) => {
    setProblem(null)
    setBusy(what)
    try {
      await onOpen(await get())
    } catch (error) {
      setProblem(words(error, 'This project could not be opened.'))
    } finally {
      setBusy(null)
    }
  }
  const read = (chosen: File) => load('file', async () => (await services.project()).readProject(chosen))
  const dropped = useEffectEvent(read)
  useEffect(() => {
    if (!file) return
    const timer = setTimeout(() => void dropped(file))
    return () => clearTimeout(timer)
  }, [file])
  const remove = async (id: string) => {
    setProblem(null)
    try {
      await (await services.project()).deleteLocal(id)
      deletedFromBrowser(id)
      setAsking(null)
      await refresh()
    } catch (error) {
      setProblem(words(error, 'This project could not be deleted.'))
    }
  }

  return (
    <Dialog
      title="Open a project"
      open={open}
      onClose={onClose}
      actions={
        <>
          <Button icon={FolderOpen} disabled={busy !== null} onClick={() => input.current?.click()}>
            Open a .3dyou file
          </Button>
          <input
            ref={input}
            type="file"
            accept=".3dyou"
            hidden
            data-project-file
            onChange={(e) => {
              const chosen = e.target.files?.[0]
              e.target.value = ''
              if (chosen) void read(chosen)
            }}
          />
        </>
      }
    >
      {before}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {list === null ? (
        <Spinner label="Looking for saved projects" />
      ) : list.length === 0 ? (
        <p className={css.lead}>Nothing is saved in this browser yet. If you kept a project as a file, open it here.</p>
      ) : (
        <ul className={css.projects}>
          {list.map((p) => (
            <li key={p.id} className={css.project}>
              {asking === p.id ? (
                <div className={css.ask} role="alertdialog" aria-label={`Delete ${p.name}`}>
                  <p>Delete “{p.name}” from this browser? This cannot be undone.</p>
                  <div className={css.askButtons}>
                    <Button onClick={() => setAsking(null)} autoFocus>
                      Keep it
                    </Button>
                    <Button kind="primary" icon={Trash2} onClick={() => void remove(p.id)}>
                      Delete project
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <button type="button" className={css.open} disabled={busy !== null} onClick={() => void load(p.id, async () => {
                    const project = await (await services.project()).openLocal(p.id)
                    openedFromBrowser(p.id, p.saved)
                    return project
                  })}>
                    <Thumbnail blob={p.thumbnail} />
                    <span>
                      <b>{p.name || 'Avatar without a name'}</b>
                      <span className={css.small}>{p.id === current ? 'Open now, saved' : 'Saved'} {savedText(p.saved)}, {bytesText(p.bytes)}</span>
                    </span>
                    {busy === p.id && <Spinner />}
                  </button>
                  <IconButton label={`Delete ${p.name}`} icon={Trash2} disabled={busy !== null} onClick={() => setAsking(p.id)} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {busy === 'file' && <Spinner label="Opening the file" />}
      <p className={css.small}>Projects stay on this device. Clearing the data of this site in your browser removes them.</p>
    </Dialog>
  )
}
