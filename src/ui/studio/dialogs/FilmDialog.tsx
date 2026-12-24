import { Clapperboard, Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useAvatar } from '@/avatar/store'
import { services } from '@/studio/services'
import { useStudio } from '@/studio/state'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { bytesText } from '@/ui/format'
import { Button, Dialog, Notice, TapeProgress, TapeSlider, Toggle } from '@/ui/kit'
import { useSession } from '../session'

/** Mounted while it is open, so that every visit starts fresh. */
export function FilmDialog(props: Parameters<typeof Film>[0]) {
  return props.open ? <Film {...props} /> : null
}

function Film({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useSession()
  const [seconds, setSeconds] = useState(6)
  const [turn, setTurn] = useState(true)
  const [share, setShare] = useState<number | null>(null)
  const [film, setFilm] = useState<{ blob: Blob; url: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const canRecord = typeof MediaRecorder !== 'undefined'
  const here = useRef(true)

  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  useEffect(() => () => void (film && URL.revokeObjectURL(film.url)), [film])

  const record = async () => {
    if (!session) return
    setProblem(null)
    setFilm(null)
    setShare(0)
    if (session && useStudio.getState().comparing) session.compare(false)
    useStudio.setState({ posing: false })
    try {
      const blob = await session.film({ seconds, turn }, (s) => here.current && setShare(s))
      if (here.current) setFilm({ blob, url: URL.createObjectURL(blob) })
    } catch (error) {
      if (here.current) setProblem(error instanceof Error ? error.message : 'The film could not be recorded.')
    } finally {
      if (here.current) setShare(null)
    }
  }
  const keep = async () => {
    if (!film) return
    try {
      const { download } = await services.exporter()
      download(film.blob, useAvatar.getState().spec.name, film.blob.type.includes('mp4') ? 'mp4' : 'webm')
      useStudio.getState().say('Film saved to your downloads.', 'ok')
      onClose()
    } catch {
      setProblem('The film could not be saved. Check your connection and try again.')
    }
  }

  return (
    <Dialog
      title="Record a film"
      open={open}
      // a film that is being recorded keeps the stage busy, so leaving has to wait
      onClose={() => share === null && onClose()}
      actions={
        <>
          <Button kind={film ? 'plain' : 'primary'} icon={Clapperboard} disabled={!canRecord || !session || share !== null} onClick={() => void record()}>
            {film ? 'Record again' : 'Record'}
          </Button>
          {film && (
            <Button kind="primary" icon={Download} onClick={() => void keep()}>
              Save film, {bytesText(film.blob.size)}
            </Button>
          )}
        </>
      }
    >
      {!canRecord && <Notice tone="warn">This browser cannot record films. Take a picture instead, or open 3DYou in a newer browser.</Notice>}
      {problem && <Notice tone="warn">{problem}</Notice>}
      {film && <div className={dialogs.previewBox}><video className={dialogs.preview} src={film.url} autoPlay loop muted playsInline controls /></div>}
      {share !== null ? (
        <>
          <p className={dialogs.lead} role="status">Recording what plays on the stage. Keep this tab in front.</p>
          <TapeProgress value={share} label="Recording" />
        </>
      ) : (
        !film && (
          <div className={dialogs.fields}>
            <p className={dialogs.lead}>The film shows the stage as it is now, with the movement that plays.</p>
            <TapeSlider label="Length" value={seconds} min={2} max={30} step={1} unit="s" onChange={setSeconds} />
            <Toggle label="Turn once around" hint="As on a turntable, seen from every side." checked={turn} onChange={setTurn} />
          </div>
        )
      )}
    </Dialog>
  )
}
