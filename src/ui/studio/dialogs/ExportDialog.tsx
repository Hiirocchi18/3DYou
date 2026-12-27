import { Download } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useAvatar } from '@/avatar/store'
import type { ExportFormat, ModelOptions } from '@/export'
import { clipInfo } from '@/motion'
import { services } from '@/studio/services'
import { useStudio } from '@/studio/state'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { bytesText } from '@/ui/format'
import { Button, Dialog, Notice, Segmented, Select, Spinner, TapeProgress, TapeSlider, Toggle } from '@/ui/kit'
import { useSession } from '../session'
import { clipLabel } from '../StageOverlays'

const GROUPS = [
  { legend: 'The avatar', hair: false },
  { legend: 'Only the hair', hair: true },
]
/** Movements that suit most uses of a model, next to the one that plays. */
const COMMON = ['idle', 'walk', 'wave', 'jog']

/** Mounted while it is open, so that every visit starts fresh. */
export function ExportDialog(props: Parameters<typeof Export>[0]) {
  return props.open ? <Export {...props} /> : null
}

function Export({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useSession()
  const [formats, setFormats] = useState<ExportFormat[] | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [options, setOptions] = useState<ModelOptions>({ clips: [], face: true, hair: true, texture: 2048, printHeight: 180 })
  const [share, setShare] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const running = useRef<AbortController | null>(null)
  const clip = useAvatar((s) => s.spec.motion.clip)
  const bald = useAvatar((s) => s.spec.hair.style === 'none')

  useEffect(() => {
    services.exporter().then(
      ({ FORMATS }) => {
        setFormats(FORMATS)
        setChosen((c) => c ?? FORMATS[0]?.id ?? null)
      },
      () => setProblem('The exporters could not be loaded. Check your connection and open this again.'),
    )
  }, [])
  useEffect(() => () => running.current?.abort(), [])

  const format = formats?.find((f) => f.id === chosen)
  // only GLB can carry a face and movements
  const alive = format?.id === 'glb'
  const offered = useMemo(() => [...new Set([clip, ...COMMON])].filter((id) => clipInfo(id)), [clip])

  const run = async () => {
    if (!format || !session) return
    const abort = new AbortController()
    running.current = abort
    setProblem(null)
    setShare(0)
    try {
      const { spec, scan } = useAvatar.getState()
      const blob = await format.run({ stage: session.stage, view: session.view, hair: session.hair, spec, scan, stance: session.stance, garments: session.garments }, options, (s) => !abort.signal.aborted && setShare(s), abort.signal)
      if (abort.signal.aborted) return
      const { download } = await services.exporter()
      download(blob, spec.name, format.extension)
      useStudio.getState().say(`${format.label} saved to your downloads, ${bytesText(blob.size)}.`, 'ok')
      onClose()
    } catch (error) {
      if (!abort.signal.aborted) setProblem(error instanceof Error ? error.message : 'This file could not be made.')
    } finally {
      setShare(null)
    }
  }
  /** What can be set for one kind of file, right below it. */
  const choices = ({ id, kind }: ExportFormat) => (
    <>
      {id === 'stl' ? (
        <TapeSlider label="Height of the print" unit="mm" value={options.printHeight ?? 180} min={50} max={400} step={5} onChange={(printHeight) => setOptions({ ...options, printHeight })} />
      ) : (
        <Select label="Texture size" value={String(options.texture) as '1024' | '2048' | '4096'} options={[{ value: '1024', label: '1024, light' }, { value: '2048', label: '2048, balanced' }, { value: '4096', label: '4096, finest' }]} onChange={(v) => setOptions({ ...options, texture: Number(v) as ModelOptions['texture'] })} />
      )}
      {alive && <Toggle label="Face that can move" hint="52 expressions, also for face tracking." checked={options.face} onChange={(face) => setOptions({ ...options, face })} />}
      {!bald && kind === 'model' && <Toggle label="Hair" checked={options.hair} onChange={(hair) => setOptions({ ...options, hair })} />}
      {alive && (
        <Segmented
          label="Movements"
          value={options.clips.length === 0 ? 'none' : options.clips.length === 1 ? 'one' : 'some'}
          options={[{ value: 'none', label: 'None' }, ...(clipInfo(clip) ? [{ value: 'one' as const, label: 'This one' }] : []), { value: 'some', label: 'A few' }]}
          onChange={(v) => setOptions({ ...options, clips: v === 'none' ? [] : v === 'one' ? [clip] : offered })}
        />
      )}
      {alive && options.clips.length > 0 && <p className={dialogs.small}>{options.clips.map(clipLabel).join(', ')}</p>}
    </>
  )
  const leave = () => {
    running.current?.abort()
    onClose()
  }

  return (
    <Dialog
      title="Export"
      open={open}
      onClose={leave}
      actions={
        share === null ? (
          <Button kind="primary" icon={Download} disabled={!format || !session || (format.kind === 'hair' && bald)} onClick={() => void run()}>
            {format ? `Save ${format.label}` : 'Save file'}
          </Button>
        ) : (
          <div className={dialogs.making}>
            <TapeProgress value={share} label={`Making ${format?.label ?? 'the file'}`} />
            <span className={dialogs.small} role="status">{`Making ${format?.label ?? 'the file'}`}</span>
            <Button onClick={() => running.current?.abort()}>Stop</Button>
          </div>
        )
      }
    >
      <p className={dialogs.lead}>Take your avatar to other programs. Files are made on this device.</p>
      {problem && <Notice tone="warn">{problem}</Notice>}
      {!formats && !problem && <Spinner label="Loading the exporters" />}
      {formats?.length === 0 && <Notice>There is nothing to export to in this version. Pictures, films and project files work.</Notice>}
      {formats &&
        GROUPS.map(({ legend, hair }) => {
          const group = formats.filter((f) => (f.kind === 'hair') === hair)
          return group.length > 0 && (
            <fieldset key={legend} className={dialogs.format} disabled={share !== null}>
              <legend className={dialogs.legend}>{legend}</legend>
              {hair && bald ? (
                <p className={dialogs.small}>This avatar wears no hair. Choose a style in the Hair tab first.</p>
              ) : (
                group.map((f) => (
                  <Fragment key={f.id}>
                    <label className={dialogs.option}>
                      <input type="radio" name="format" value={f.id} checked={f.id === chosen} onChange={() => setChosen(f.id)} />
                      <b>{f.label}</b>
                      <span className={dialogs.small}>{f.hint}</span>
                    </label>
                    {f.id === chosen && !hair && <div className={dialogs.choices}>{choices(f)}</div>}
                  </Fragment>
                ))
              )}
            </fieldset>
          )
        })}
    </Dialog>
  )
}
