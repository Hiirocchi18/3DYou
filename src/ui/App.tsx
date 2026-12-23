/** The way through the app: start, measuring, the curtain opening, the studio. */
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import type { Scan } from '@/avatar/types'
import { openBlank, openExample, openProject, openScan } from '@/studio/documents'
import type { Project } from '@/project'
import { followTheme } from '@/studio/settings'
import { useStudio } from '@/studio/state'
import { bytesText } from '@/ui/format'
import { SwingTag, TapeProgress } from '@/ui/kit'
import { Credits } from './dialogs/Credits'
import { Examples } from './dialogs/Examples'
import { Projects } from './dialogs/Projects'
import css from './App.module.css'
import { Measure } from './measure/Measure'
import { Curtain } from './start/Curtain'
import { Start } from './start/Start'

const loadStudio = () => import('./studio/Studio')
const Studio = lazy(loadStudio)

type Place = { at: 'start' } | { at: 'measure'; file: File; key: number } | { at: 'studio'; key: number }
let keys = 0

export function App() {
  const [place, setPlace] = useState<Place>({ at: 'start' })
  const [open, setOpen] = useState(false)
  const [gone, setGone] = useState(false)
  const [dialog, setDialog] = useState<'examples' | 'projects' | 'credits' | null>(null)
  const phase = useStudio((s) => s.phase)

  useEffect(followTheme, [])

  const enter = useCallback(() => {
    setDialog(null)
    setOpen(false)
    setGone(false)
    useStudio.setState({ phase: 'loading', tab: 'body', message: null })
    setPlace({ at: 'studio', key: ++keys })
  }, [])

  // the curtain only opens on something worth seeing; a failure is explained in front of it
  useEffect(() => useStudio.subscribe((now, before) => now.phase === 'ready' && before.phase !== 'ready' && setOpen(true)), [])

  const photo = (file: File) => {
    // the studio is needed next, whatever the answers are
    void loadStudio().catch(() => undefined)
    setPlace({ at: 'measure', file, key: ++keys })
  }
  const scanned = async (scan: Scan) => {
    await openScan(scan)
    enter()
  }
  const project = async (chosen: Project) => {
    await openProject(chosen)
    enter()
  }
  const leave = () => {
    setPlace({ at: 'start' })
    setOpen(false)
    setGone(false)
  }

  return (
    <>
      {place.at === 'studio' && (
        <Suspense fallback={null}>
          <Studio key={place.key} onLeave={leave} />
        </Suspense>
      )}
      {place.at !== 'start' && !gone && (
        <div className={css.front} data-open={open || undefined}>
          <Curtain open={open} className={css.curtain} onOpened={() => setGone(true)} />
          {place.at === 'measure' && <Measure key={place.key} file={place.file} onScan={(scan) => void scanned(scan)} onBack={leave} onPhoto={photo} />}
          {place.at === 'studio' && !open && phase === 'loading' && <Opening />}
        </div>
      )}
      {place.at === 'start' && (
        <Start
          onPhoto={photo}
          onBlank={() => {
            openBlank()
            enter()
          }}
          onExample={() => setDialog('examples')}
          onProject={() => setDialog('projects')}
          onCredits={() => setDialog('credits')}
        />
      )}
      <Examples
        open={dialog === 'examples'}
        onClose={() => setDialog(null)}
        onChoose={(id) => {
          openExample(id)
          enter()
        }}
      />
      <Projects open={dialog === 'projects'} onClose={() => setDialog(null)} onOpen={project} />
      <Credits open={dialog === 'credits'} onClose={() => setDialog(null)} />
    </>
  )
}

/** What hangs on the closed curtain while the studio is being set up. */
function Opening() {
  const { loaded, total } = useStudio((s) => s.bytes)
  return (
    <div className={css.opening}>
      <SwingTag className={css.tag}>
        <div className={css.message} role="status">
          <h1>Setting up the room</h1>
          <TapeProgress value={total > 0 ? Math.min(0.95, (loaded / total) * 0.7 + 0.05) : 0.05} label="Setting up the room" />
          <p>{total > 0 && loaded < total ? `${bytesText(loaded)} of ${bytesText(total)}` : total > 0 ? 'Dressing the avatar' : 'Getting ready'}</p>
        </div>
      </SwingTag>
    </div>
  )
}
