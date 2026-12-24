import { FolderOpen, ImageUp, Sparkles, UserRound } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { Button, Notice, SwingTag } from '@/ui/kit'
import { Curtain } from './Curtain'
import { useCanDraw } from './graphics'
import { StandingFigure } from './StandingFigure'
import css from './Start.module.css'

export function Start({ onPhoto, onBlank, onExample, onProject, onCredits }: { onPhoto: (file: File) => void; onBlank: () => void; onExample: () => void; onProject: () => void; onCredits: () => void }) {
  const [over, setOver] = useState(false)
  const drawable = useCanDraw()
  const take = (files: FileList | null) => {
    const file = files?.[0]
    if (file) onPhoto(file)
  }
  // a photo that misses the frame still counts; without this the browser would leave the page and show the file
  const dropped = useEffectEvent((e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    take(e.dataTransfer?.files ?? null)
  })
  useEffect(() => {
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setOver(e.type === 'dragover')
    }
    window.addEventListener('dragover', drag)
    window.addEventListener('dragleave', drag)
    window.addEventListener('drop', dropped)
    return () => {
      window.removeEventListener('dragover', drag)
      window.removeEventListener('dragleave', drag)
      window.removeEventListener('drop', dropped)
    }
  }, [])
  return (
    <div className={css.start}>
      <div className={css.booth}>
        <Curtain open={false} className={css.curtain}>
          <div className={css.print}>Turn a photo into a 3D you</div>
        </Curtain>
        <span className={css.wordmark}>3DYou</span>
        <main className={css.content}>
          <h1 className="visually-hidden">Turn a photo into a 3D you</h1>
          <div className={css.lead}>
            <p>Built in your browser. The photo stays on this device.</p>
            <div className={css.routes}>
              <Button className={css.route} icon={Sparkles} onClick={onExample}>
                Try an example
              </Button>
              <Button className={css.route} icon={UserRound} onClick={onBlank}>
                Start without a photo
              </Button>
              <Button className={css.route} icon={FolderOpen} onClick={onProject}>
                Open a project
              </Button>
            </div>
            <button type="button" className={css.credits} onClick={onCredits}>
              Credits and licences
            </button>
          </div>
          <div className={css.hanger}>
            <svg className={css.string} viewBox="0 0 60 150" preserveAspectRatio="none" aria-hidden>
              <path d="M30 0V146" fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            </svg>
            <SwingTag>
              <div className={css.form}>
                {!drawable && (
                  <div role="alert">
                    <Notice tone="warn">This browser cannot draw 3D graphics, so the avatar could not be shown. Turn on hardware acceleration in its settings, or use a current version of Chrome, Edge, Safari or Firefox.</Notice>
                  </div>
                )}
                <label className={css.drop} data-over={over || undefined}>
                  <StandingFigure className={css.figure} />
                  <input type="file" accept="image/*" aria-label="Choose a full-body photo" onChange={(e) => take(e.target.files)} />
                </label>
                <p className={css.advice}>
                  <b className={css.drops}>Drop a full-body photo here</b>
                  <b className={css.taps}>Start with a full-body photo</b>
                  <span>Head to shoes, arms a little away from your sides</span>
                </p>
                <Button kind="primary" icon={ImageUp} wide onClick={(e) => (e.currentTarget.parentElement?.querySelector('input[type=file]') as HTMLInputElement | null)?.click()}>
                  Choose a photo
                </Button>
              </div>
            </SwingTag>
          </div>
        </main>
      </div>
    </div>
  )
}
