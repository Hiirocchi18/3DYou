/** From a chosen photo to a scan: a look at the photo, two questions, the measuring, and what to do when it fails. */
import { ArrowLeft, Image as Picture, ImageUp, RotateCcw, Ruler, X } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Scan } from '@/avatar/types'
import type { PersonBox } from '@/photo/types'
import type { ScanAnswers, ScanFailure, ScanMarks, ScanProgress, ScanStep } from '@/scan'
import { SKIN_TONES } from '@/scan/tones'
import { services } from '@/studio/services'
import { changeSettings, useSettings } from '@/studio/settings'
import { useDrops } from '@/ui/drop'
import { bytesText, heightText, readHeight } from '@/ui/format'
import { Button, IconButton, Notice, Segmented, Swatches, SwingTag, TapeProgress, TextField } from '@/ui/kit'
import { useLeaveWarning } from '@/ui/leave'
import { timeLeft } from './left'
import { Marks } from './Marks'
import { everybodyOnce, type Somebody } from './people'
import css from './Measure.module.css'

const STEPS: { id: ScanStep; doing: string; done: string }[] = [
  { id: 'open', doing: 'Opening your photo', done: 'Photo opened' },
  { id: 'download', doing: 'Fetching the measuring tools', done: 'Measuring tools ready' },
  { id: 'look', doing: 'Looking for a person', done: 'Person found' },
  { id: 'measure', doing: 'Measuring face, hands and outline', done: 'Face, hands and outline measured' },
  { id: 'shape', doing: 'Shaping body and face', done: 'Body and face shaped' },
  { id: 'clothes', doing: 'Cutting your clothes', done: 'Clothes cut' },
  { id: 'hair', doing: 'Combing out your hair', done: 'Hair combed out' },
  { id: 'paint', doing: 'Painting skin and cloth', done: 'Skin and cloth painted' },
]

const EMPTY: ScanMarks = { photo: null, outline: null, face: null, hands: [], tapes: [] }
/** The builds a person can start from. The photo decides the rest. */
const FRAMES = { auto: null, hips: 0.1, even: 0.5, shoulders: 0.9 } as const
type FrameChoice = keyof typeof FRAMES

type Stage =
  | { is: 'check' }
  | { is: 'running'; progress: ScanProgress | null; left?: string | null }
  | { is: 'people'; progress: ScanProgress | null; people: Somebody[]; size: { width: number; height: number }; pick: (index: number) => void }
  | { is: 'failed'; code: ScanFailure; message: string }

const useObjectUrl = (file: Blob | null): string | null => {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!file) return
    const made = URL.createObjectURL(file)
    // a moment later, because the address belongs to this effect and not to the render before it
    const timer = setTimeout(() => setUrl(made))
    return () => {
      clearTimeout(timer)
      setUrl(null)
      URL.revokeObjectURL(made)
    }
  }, [file])
  return url
}

/** Draws the upright photo of the scan for pictures the browser cannot show by itself. */
function Bitmap({ image }: { image: ImageBitmap }) {
  const draw = useCallback((canvas: HTMLCanvasElement | null) => {
    if (!canvas || !image.width) return
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')?.drawImage(image, 0, 0)
  }, [image])
  return <canvas ref={draw} className={css.photo} />
}

interface Props {
  file: File
  height: string
  onHeight: (text: string) => void
  /** Lightness of the skin as the person says it, or null to go by the photo. */
  skin: number | null
  onSkin: (lightness: number | null) => void
  onScan: (scan: Scan) => void
  onBack: () => void
  onPhoto: (file: File) => void
}

export function Measure({ file, height, onHeight, skin, onSkin, onScan, onBack, onPhoto }: Props) {
  const units = useSettings((s) => s.units)
  const url = useObjectUrl(file)
  const [broken, setBroken] = useState(false)
  const [aspect, setAspect] = useState(3 / 4)
  const [frame, setFrame] = useState<FrameChoice>('auto')
  const [face, setFace] = useState<File | null>(null)
  const [stage, setStage] = useState<Stage>({ is: 'check' })
  // on the picture it is another photo, anywhere else the close-up that this page asks for
  const onPicture = (at: Element | null) => at?.closest('[data-photo]') !== null
  const under = useDrops((dropped, at) => {
    if (stage.is === 'failed' || (stage.is === 'check' && onPicture(at))) onPhoto(dropped)
    else if (stage.is === 'check') setFace(dropped)
  })
  const over = under && (stage.is === 'failed' || stage.is === 'check') ? (stage.is === 'failed' || onPicture(under) ? 'photo' : 'face') : null
  const running = useRef<AbortController | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const metres = height.trim() ? readHeight(height, units) : null
  const tone = SKIN_TONES.find((t) => t.lightness === skin)
  const wrong = height.trim() !== '' && (metres === null || metres < 1.2 || metres > 2.3)

  useEffect(() => () => running.current?.abort(), [])
  useLeaveWarning(stage.is === 'running' || stage.is === 'people')
  // the heading tells screen readers which step came up
  useEffect(() => title.current?.focus(), [stage.is])

  const start = async () => {
    running.current?.abort()
    const abort = new AbortController()
    running.current = abort
    const answers: ScanAnswers = { height: wrong ? null : metres, frame: FRAMES[frame], skin }
    setStage({ is: 'running', progress: null })
    let last: ScanProgress | null = null
    let began = 0
    try {
      const { scanPhoto } = await services.scan()
      const scan = await scanPhoto(file, answers, {
        face,
        signal: abort.signal,
        onProgress: (now) => {
          if (abort.signal.aborted) return
          // several readers work at a time, and the slower one must not pull the tape back
          const progress = { ...now, done: Math.max(last?.done ?? 0, now.done) }
          last = progress
          if (progress.step === 'measure') began ||= performance.now()
          const left = began ? timeLeft((performance.now() - began) / 1000, progress.done) : null
          const { photo } = progress.marks
          if (photo?.width) setAspect(photo.width / photo.height)
          setStage((s) => (s.is === 'people' ? { ...s, progress } : { is: 'running', progress, left }))
        },
        choose: (photo, people) =>
          new Promise((resolve, reject) => {
            abort.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true })
            const known = everybodyOnce(people)
            if (known.length === 1) return resolve(known[0].index)
            const size = { width: photo.width, height: photo.height }
            setStage({ is: 'people', progress: last, people: known, size, pick: (index) => { setStage({ is: 'running', progress: last }); resolve(index) } })
          }),
      })
      if (!abort.signal.aborted) onScan(scan)
    } catch (error) {
      if (abort.signal.aborted) return
      const known = error instanceof Error && 'code' in error && typeof error.code === 'string'
      if (!known) console.warn(error)
      setStage({
        is: 'failed',
        code: known ? (error.code as ScanFailure) : 'broken',
        message: known ? error.message : 'Something went wrong while measuring this photo. Try again, or use another photo.',
      })
    }
  }

  const cancel = () => {
    running.current?.abort()
    setStage({ is: 'check' })
  }

  const progress = stage.is === 'running' || stage.is === 'people' ? stage.progress : null
  const marks = progress?.marks ?? EMPTY

  let side: ReactNode
  if (stage.is === 'check')
    side = (
      <form
        className={css.side}
        onSubmit={(e) => {
          e.preventDefault()
          void start()
        }}
      >
        <h1 ref={title} tabIndex={-1}>Three questions first</h1>
        <div className={css.height}>
          <TextField
            label="Your height"
            value={height}
            inputMode={units === 'metric' ? 'decimal' : 'text'}
            placeholder={units === 'metric' ? 'For example 172' : 'For example 5 ft 8 in'}
            error={wrong ? (units === 'metric' ? 'Enter a height between 120 and 230 cm.' : 'Enter a height between 3 ft 11 in and 7 ft 6 in.') : null}
            hint={metres && !wrong ? `${heightText(metres, units)}, without shoes` : 'Without shoes. Optional.'}
            onChange={onHeight}
          />
          <Segmented label="Units" quietLabel value={units} options={[{ value: 'metric', label: 'cm' }, { value: 'imperial', label: 'ft, in' }]} onChange={(v) => changeSettings({ units: v })} />
        </div>
        <div className={css.builds}>
          <Segmented
            label="Build to start from"
            value={frame}
            options={[{ value: 'auto', label: 'From the photo' }, { value: 'hips', label: 'Wider hips' }, { value: 'even', label: 'Even' }, { value: 'shoulders', label: 'Wider shoulders' }]}
            onChange={setFrame}
          />
          <p className={css.small}>Only a starting point. The photo decides, and you can change everything later.</p>
        </div>
        <div className={css.skin}>
          <Swatches
            label="Your skin"
            value={tone?.hex ?? ''}
            colours={SKIN_TONES}
            none={{ name: 'From the photo', icon: Picture }}
            custom={false}
            onChange={(hex) => onSkin(SKIN_TONES.find((t) => t.hex === hex)?.lightness ?? null)}
          />
          <p className={css.small}>
            <strong>{tone?.name ?? 'From the photo'}.</strong> {tone ? 'The light of the photo is worked out from it.' : 'A photo can only guess it. Hold a hand beside these tones and choose the closest.'}
          </p>
        </div>
        <FaceSlot file={face} over={over === 'face'} onFile={setFace} />
        <div className={css.go}>
          <Button kind="primary" icon={Ruler} type="submit" wide disabled={wrong}>
            Take my measurements
          </Button>
          <p className={css.small}>The photo stays on this device.</p>
        </div>
      </form>
    )
  else if (stage.is === 'failed')
    side = (
      <div className={css.side}>
        <h1 ref={title} tabIndex={-1}>{FAILED[stage.code].title}</h1>
        <p className={css.text} role="alert">{stage.message}</p>
        {FAILED[stage.code].photo && stage.code !== 'unreadable' && (
          <ul className={css.tips}>
            <li>Head to shoes, and large in the picture</li>
            <li>Facing the camera, arms a little away from your sides</li>
            <li>Even light, and nobody in front of you</li>
          </ul>
        )}
        <div className={css.buttons}>
          <PhotoButton primary={FAILED[stage.code].photo} onPhoto={onPhoto} />
          <Button kind={FAILED[stage.code].photo ? 'plain' : 'primary'} icon={RotateCcw} wide onClick={() => void start()}>
            Try again
          </Button>
        </div>
      </div>
    )
  else if (stage.is === 'people')
    side = (
      <div className={css.side}>
        <h1 ref={title} tabIndex={-1}>Who should it be?</h1>
        <p className={css.text}>There are {stage.people.length} people in this photo. Choose one in the picture or here.</p>
        <div className={css.buttons}>
          {order(stage.people).map(({ index }, i) => (
            <Button key={index} wide onClick={() => stage.pick(index)}>
              Person {i + 1}{place(i, stage.people.length)}
            </Button>
          ))}
        </div>
        <Button kind="quiet" icon={X} wide onClick={cancel}>
          Stop measuring
        </Button>
      </div>
    )
  else side = <Running title={title} progress={stage.progress} left={stage.left ?? null} onCancel={cancel} />

  return (
    <main className={css.measure}>
      <SwingTag className={css.tag}>
        <div className={css.back}>
          <IconButton label="Back to the start" icon={ArrowLeft} onClick={onBack} />
        </div>
        <div className={css.columns}>
          <div className={css.frame} data-photo data-over={over === 'photo' || undefined} style={{ '--aspect': aspect } as CSSProperties}>
            {marks.photo?.width ? (
              <Bitmap image={marks.photo} />
            ) : broken || !url ? (
              <p className={css.noPreview}>This browser cannot show a preview of this file.</p>
            ) : (
              <img className={css.photo} src={url} alt="Your photo" onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} onError={() => setBroken(true)} />
            )}
            <Marks marks={marks} aspect={aspect} units={units} />
            {stage.is === 'running' && <span className={css.sweep} aria-hidden />}
            {stage.is === 'people' &&
              order(stage.people).map(({ box, index }, i) => (
                <button key={index} type="button" className={css.person} style={shares(box, stage.size)} onClick={() => stage.pick(index)}>
                  <span>Person {i + 1}</span>
                </button>
              ))}
          </div>
          {side}
        </div>
      </SwingTag>
    </main>
  )
}

const FAILED: Record<ScanFailure, { title: string; photo: boolean }> = {
  unreadable: { title: 'This file did not open', photo: true },
  nobody: { title: 'Nobody found', photo: true },
  'too-small': { title: 'The person is too small', photo: true },
  download: { title: 'The download stopped', photo: false },
  memory: { title: 'Not enough memory', photo: false },
  broken: { title: 'Measuring stopped', photo: false },
}

/** People from left to right, as they stand in the picture. */
const order = (people: Somebody[]) => [...people].sort((a, b) => a.box.x + a.box.width / 2 - b.box.x - b.box.width / 2)
const place = (i: number, n: number) => (i === 0 ? ', on the left' : i === n - 1 ? ', on the right' : '')

/** Boxes come in pixels of the photo, or already as shares of it. */
function shares(b: PersonBox, size: { width: number; height: number }) {
  const pixels = b.width > 1.5 || b.height > 1.5
  const [w, h] = pixels ? [size.width || 1, size.height || 1] : [1, 1]
  return { left: `${(b.x / w) * 100}%`, top: `${(b.y / h) * 100}%`, width: `${(b.width / w) * 100}%`, height: `${(b.height / h) * 100}%` }
}

function PhotoButton({ primary, onPhoto }: { primary: boolean; onPhoto: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button kind={primary ? 'primary' : 'plain'} icon={ImageUp} wide onClick={() => input.current?.click()}>
        Choose another photo
      </Button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && onPhoto(e.target.files[0])} />
    </>
  )
}

function FaceSlot({ file, over, onFile }: { file: File | null; over: boolean; onFile: (file: File | null) => void }) {
  const url = useObjectUrl(file)
  const id = useId()
  return (
    <div className={css.face}>
      <label className={css.faceDrop} data-over={over || undefined} htmlFor={id}>
        {url ? <img src={url} alt="" /> : <ImageUp aria-hidden />}
      </label>
      <div>
        <label className={css.faceLabel} htmlFor={id}>{file ? 'Close-up added' : 'Add a close-up of your face'}</label>
        <p className={css.small}>{file ? file.name : 'Optional, but it helps most: relaxed face, eyes on the camera, soft light.'}</p>
      </div>
      <input id={id} className="visually-hidden" type="file" accept="image/*" onChange={(e) => {
        const chosen = e.target.files?.[0]
        // an emptied field reports the same file again after it was removed here
        e.target.value = ''
        if (chosen) onFile(chosen)
      }} />
      {file && <IconButton label="Remove the close-up" icon={X} onClick={() => onFile(null)} />}
    </div>
  )
}

function Running({ title, progress, left, onCancel }: { title: React.RefObject<HTMLHeadingElement | null>; progress: ScanProgress | null; left: string | null; onCancel: () => void }) {
  const at = progress ? STEPS.findIndex((s) => s.id === progress.step) : 0
  const now = STEPS[Math.max(0, at)]
  const { bytes } = progress ?? { bytes: null }
  // the list only shows a download when there is one
  const [downloads, setDownloads] = useState(false)
  if (bytes && !downloads) setDownloads(true)
  const steps = STEPS.filter((s) => s.id !== 'download' || downloads || progress?.step === 'download')
  return (
    <div className={css.side}>
      <h1 ref={title} tabIndex={-1}>Hold still</h1>
      <p className={css.now} role="status">{now.doing}</p>
      <TapeProgress value={progress?.done ?? 0} label="Measuring" />
      <ol className={css.steps}>
        {steps.map((s) => {
          const i = STEPS.indexOf(s)
          return (
            <li key={s.id} data-state={i < at ? 'done' : i === at ? 'now' : 'later'} aria-current={i === at ? 'step' : undefined}>
              {i < at ? s.done : s.doing}
            </li>
          )
        })}
      </ol>
      {bytes && progress?.step === 'download' && (
        <Notice>
          {bytesText(bytes.loaded)}{bytes.total > 0 && ` of ${bytesText(bytes.total)}`}. Only the first visit needs this download. After that it is kept in this browser.
        </Notice>
      )}
      <p className={css.small}><strong>{left ?? 'This can take a few minutes.'}</strong> It goes on while you look at something else, as long as this page stays open.</p>
      <Button kind="quiet" icon={X} onClick={onCancel}>
        Stop measuring
      </Button>
    </div>
  )
}
