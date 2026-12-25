import { Download } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAvatar } from '@/avatar/store'
import { services } from '@/studio/services'
import { useStudio } from '@/studio/state'
import dialogs from '@/ui/dialogs/dialogs.module.css'
import { bytesText } from '@/ui/format'
import { Button, Dialog, Notice, Segmented, Select, Spinner, Toggle } from '@/ui/kit'
import { useSession } from '../session'

type Shape = 'screen' | 'portrait' | 'square' | 'story'
const RATIO: Record<Shape, number | null> = { screen: null, portrait: 3 / 4, square: 1, story: 9 / 16 }
const SIZES = [
  { value: '1080', label: 'Small, 1080 pixels' },
  { value: '2160', label: 'Large, 2160 pixels' },
  { value: '3840', label: '4K, 3840 pixels' },
] as const
type Size = (typeof SIZES)[number]['value']

/** Whole pixels with the given longest side. */
export function pictureSize(longest: number, ratio: number): { width: number; height: number } {
  return ratio > 1 ? { width: longest, height: Math.round(longest / ratio) } : { width: Math.round(longest * ratio), height: longest }
}

/** Mounted while it is open, so that every visit starts fresh. */
export function PictureDialog(props: Parameters<typeof Picture>[0]) {
  return props.open ? <Picture {...props} /> : null
}

function Picture({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useSession()
  const [shape, setShape] = useState<Shape>('portrait')
  const [size, setSize] = useState<Size>(session?.stage.quality === 'low' ? '1080' : '2160')
  const [transparent, setTransparent] = useState(false)
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  // clothes and hair that are still on their way belong in the picture
  const working = useStudio((s) => Object.values(s.parts).some((p) => p.state === 'busy'))

  useEffect(() => {
    if (!session || working) return
    let here = true
    let url = ''
    const { clientWidth, clientHeight } = session.stage.canvas
    // without a graphics card every exposure takes seconds, and the first few do most of the work
    // a breath first, so that the dialog is on screen before the renderer is busy
    const timer = setTimeout(() => {
      session
        .still({ ...pictureSize(Number(size), RATIO[shape] ?? clientWidth / Math.max(1, clientHeight)), transparent, ...(session.stage.quality === 'low' && { exposures: 8 }) })
        .then((blob) => {
          if (!here) return
          url = URL.createObjectURL(blob)
          setShot({ blob, url })
        })
        .catch(() => here && setProblem('This picture could not be made. Try a smaller size.'))
    }, 60)
    return () => {
      here = false
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [session, shape, size, transparent, working])

  // the old picture goes as soon as another one is asked for
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    setShot(null)
    setProblem(null)
    set(value)
  }

  const keep = async () => {
    if (!shot) return
    try {
      const { download } = await services.exporter()
      download(shot.blob, useAvatar.getState().spec.name, 'png')
      useStudio.getState().say('Picture saved to your downloads.', 'ok')
      onClose()
    } catch {
      setProblem('The picture could not be saved. Check your connection and try again.')
    }
  }

  return (
    <Dialog title="Take a picture" open={open} onClose={onClose} actions={<Button kind="primary" icon={Download} disabled={!shot} onClick={() => void keep()}>{shot ? `Save picture, ${bytesText(shot.blob.size)}` : 'Save picture'}</Button>}>
      <div className={dialogs.previewBox}>{shot ? <img className={dialogs.preview} src={shot.url} alt="Preview of the picture" /> : !problem && <Spinner label="Developing" />}</div>
      {problem && <Notice tone="warn">{problem}</Notice>}
      <div className={dialogs.fields}>
        <Segmented label="Shape" value={shape} options={[{ value: 'portrait', label: 'Portrait' }, { value: 'square', label: 'Square' }, { value: 'story', label: 'Tall' }, { value: 'screen', label: 'Stage' }]} onChange={change(setShape)} />
        <Select label="Longest side" value={size} options={[...SIZES]} onChange={change(setSize)} />
        <Toggle label="Without a background" hint="Only the avatar, on a transparent ground." checked={transparent} onChange={change(setTransparent)} />
      </div>
    </Dialog>
  )
}
