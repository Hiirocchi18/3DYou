/** The fitting room: tabs, one panel, and the stage with everything that lies on top of it. */
import { Activity, Lamp, Scissors, Shirt, Smile, Sparkles, Ruler } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useAvatar } from '@/avatar/store'
import { keepBefore, losesWork, Saver, useSaving } from '@/studio/autosave'
import { openProject } from '@/studio/documents'
import { services } from '@/studio/services'
import { StudioSession } from '@/studio/session'
import { useSettings } from '@/studio/settings'
import { freshStudio, TABS, useStudio, type Tab } from '@/studio/state'
import type { Shot } from '@/render'
import { Button, Notice } from '@/ui/kit'
import { Credits } from '@/ui/dialogs/Credits'
import { Projects } from '@/ui/dialogs/Projects'
import { isProjectFile, useDrops } from '@/ui/drop'
import { useLeaveWarning } from '@/ui/leave'
import { ExportDialog } from './dialogs/ExportDialog'
import { FilmDialog } from './dialogs/FilmDialog'
import { HelpDialog } from './dialogs/HelpDialog'
import { LeaveDialog } from './dialogs/LeaveDialog'
import { PictureDialog } from './dialogs/PictureDialog'
import { SaveDialog } from './dialogs/SaveDialog'
import { BodyPanel } from './panels/BodyPanel'
import { FacePanel } from './panels/FacePanel'
import { FinishPanel } from './panels/FinishPanel'
import { HairPanel } from './panels/HairPanel'
import { MovePanel } from './panels/MovePanel'
import { OutfitPanel } from './panels/OutfitPanel'
import { ScenePanel } from './panels/ScenePanel'
import { SessionContext } from './session'
import { useShortcuts } from './shortcuts'
import { StageOverlays } from './StageOverlays'
import css from './studio.module.css'
import { TopBar } from './TopBar'

const TAB: Record<Tab, { label: string; icon: typeof Ruler; panel: () => React.ReactNode; shot: Shot }> = {
  body: { label: 'Body', icon: Ruler, panel: BodyPanel, shot: 'full' },
  face: { label: 'Face', icon: Smile, panel: FacePanel, shot: 'face' },
  hair: { label: 'Hair', icon: Scissors, panel: HairPanel, shot: 'bust' },
  outfit: { label: 'Outfit', icon: Shirt, panel: OutfitPanel, shot: 'full' },
  finish: { label: 'Finish', icon: Sparkles, panel: FinishPanel, shot: 'face' },
  move: { label: 'Move', icon: Activity, panel: MovePanel, shot: 'full' },
  scene: { label: 'Scene', icon: Lamp, panel: ScenePanel, shot: 'full' },
}

export type StudioDialog = 'picture' | 'film' | 'export' | 'save' | 'projects' | 'help' | 'credits' | 'leave'

export default function Studio({ onLeave }: { onLeave: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const live = useRef<StudioSession | null>(null)
  const panel = useRef<HTMLElement>(null)
  const [session, setSession] = useState<StudioSession | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [dialog, setDialog] = useState<StudioDialog | null>(null)
  const tab = useStudio((s) => s.tab)
  const phase = useStudio((s) => s.phase)

  // Every session gets a canvas of its own: one that has lost its graphics device cannot be used again.
  useEffect(() => {
    const abort = new AbortController()
    const canvas = document.createElement('canvas')
    host.current?.append(canvas)
    useStudio.setState(freshStudio())
    services
      .engine()
      .then((engine) => StudioSession.open(canvas, { engine, store: useAvatar, status: useStudio, signal: abort.signal }))
      .then((made) => {
        if (abort.signal.aborted) return made.dispose()
        live.current = made
        setSession(made)
        useStudio.setState({ phase: 'ready' })
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        console.warn(error)
        useStudio.setState({ phase: 'failed', problem: error instanceof Error ? error.message : 'The 3D view could not start.' })
      })
    return () => {
      abort.abort()
      live.current?.dispose()
      live.current = null
      setSession(null)
      canvas.remove()
    }
  }, [attempt])

  const [saver, setSaver] = useState<Saver | null>(null)
  useEffect(() => {
    const made = new Saver(useAvatar, () => live.current)
    setSaver(made)
    return () => {
      made.dispose()
      setSaver(null)
    }
  }, [])

  useEffect(() => {
    if (phase === 'ready') saver?.first()
  }, [phase, saver])
  const fromPhoto = useAvatar((s) => s.scan !== null)
  useLeaveWarning(useSaving((s) => losesWork(s.save, fromPhoto)))

  // a lost graphics device usually comes back at once; after a second loss the person decides
  const [recovered, setRecovered] = useState(false)
  useEffect(() => {
    if (phase !== 'lost' || recovered) return
    const timer = setTimeout(() => {
      setRecovered(true)
      setAttempt((n) => n + 1)
    }, 600)
    return () => clearTimeout(timer)
  }, [phase, recovered])

  const choose = (next: Tab, focus = false) => {
    useStudio.setState({ tab: next, posing: false })
    panel.current?.scrollTo({ top: 0 })
    if (session && !useStudio.getState().comparing) session.show(TAB[next].shot)
    if (focus) document.getElementById(`tab-${next}`)?.focus()
  }
  const alongTabs = (event: ReactKeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    const at = TABS.indexOf(tab)
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1 : step ? (at + step + TABS.length) % TABS.length : null
    if (to === null) return
    event.preventDefault()
    choose(TABS[to], true)
  }

  // a file dropped here must not make the browser leave the page
  const [projectFile, setProjectFile] = useState<File | null>(null)
  useDrops((file) => {
    if (!isProjectFile(file)) return useStudio.getState().say('To use another photo, choose “Start over” in the menu first.')
    setProjectFile(file)
    setDialog('projects')
  })

  useShortcuts({ session, onTab: choose, onDialog: setDialog, blocked: dialog !== null })

  const Panel = TAB[tab].panel
  const close = () => {
    setDialog(null)
    setProjectFile(null)
  }

  return (
    <SessionContext value={session}>
      <div className={css.studio}>
        <main className={css.stage} aria-label="Stage">
          <div ref={host} className={css.host} />
          {phase === 'ready' && session && <StageOverlays />}
          {/* the curtain is open by now, so an empty stage has to say what it waits for */}
          {(phase === 'failed' || phase === 'lost' || (phase === 'loading' && attempt > 0)) && (
            <Trouble retry={() => setAttempt((n) => n + 1)} automatic={phase === 'loading' || (phase === 'lost' && !recovered)} onLeave={onLeave} />
          )}
          <TopBar saver={saver} onDialog={setDialog} />
        </main>
        <div className={css.tabs} role="tablist" aria-label="What to change" aria-orientation="vertical" onKeyDown={alongTabs}>
          {TABS.map((id) => {
            const { label, icon: Icon } = TAB[id]
            return (
              <button key={id} id={`tab-${id}`} type="button" role="tab" className={css.tab} aria-selected={id === tab} aria-controls="panel" tabIndex={id === tab ? 0 : -1} onClick={() => choose(id)}>
                <Icon aria-hidden />
                <span>{label}</span>
              </button>
            )
          })}
        </div>
        <section ref={panel} id="panel" className={css.panel} role="tabpanel" aria-label={TAB[tab].label} tabIndex={-1}>
          <Panel key={tab} />
        </section>
      </div>
      <PictureDialog open={dialog === 'picture'} onClose={close} />
      <FilmDialog open={dialog === 'film'} onClose={close} />
      <ExportDialog open={dialog === 'export'} onClose={close} />
      <SaveDialog open={dialog === 'save'} onClose={close} saver={saver} onProjects={() => setDialog('projects')} />
      <Projects
        open={dialog === 'projects'}
        file={projectFile}
        onClose={close}
        current={useAvatar.getState().id}
        before={<Unsaved saver={saver} />}
        onOpen={async (project) => {
          await keepBefore(saver, fromPhoto)
          await openProject(project)
          close()
          session?.welcome(false)
        }}
      />
      <HelpDialog open={dialog === 'help'} onClose={close} />
      <Credits open={dialog === 'credits'} onClose={close} />
      <LeaveDialog open={dialog === 'leave'} onClose={close} saver={saver} onLeave={onLeave} />
    </SessionContext>
  )
}

/** Without saving by itself, opening another project would lose what is on the stage. */
function Unsaved({ saver }: { saver: Saver | null }) {
  const save = useSaving((s) => s.save)
  const autosave = useSettings((s) => s.autosave)
  const fromPhoto = useAvatar((s) => s.scan !== null)
  if ((autosave && save.state !== 'failed') || !losesWork(save, fromPhoto)) return null
  return (
    <Notice
      tone="warn"
      action={
        <Button disabled={!saver || save.state === 'saving'} onClick={() => void saver?.save(true)}>
          Save it
        </Button>
      }
    >
      The avatar on the stage is not saved. Opening another project loses its changes.
    </Notice>
  )
}

function Trouble({ retry, automatic, onLeave }: { retry: () => void; automatic: boolean; onLeave: () => void }) {
  const problem = useStudio((s) => s.problem)
  return (
    <div className={css.trouble} role="alert">
      <h2>{problem ? 'The stage could not open' : 'The graphics stopped'}</h2>
      <p>{problem ?? (automatic ? 'Your avatar is safe. The stage is being set up again.' : 'Your avatar is safe. Close other tabs that use 3D graphics, then set the stage up again.')}</p>
      {!automatic && (
        <div className={css.troubleButtons}>
          <Button kind="primary" onClick={retry}>
            Set up the stage again
          </Button>
          <Button onClick={onLeave}>Back to the start</Button>
        </div>
      )}
    </div>
  )
}
