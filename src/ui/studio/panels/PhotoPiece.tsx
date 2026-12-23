import { useCallback } from 'react'
import { useAvatar } from '@/avatar/store'
import type { PhotoPart } from '@/studio/photoParts'
import { useSession } from '../session'
import css from './panels.module.css'

const SIZE = 192

/** What came from the photo is shown as it is in the photo. */
export function PhotoPiece({ part, className = css.piece }: { part: PhotoPart; className?: string }) {
  const session = useSession()
  const photo = useAvatar((s) => s.scan?.photo)
  const draw = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      const square = photo && session?.photoPart(part)
      if (!canvas || !square) return
      const [x0, y0, size] = [Math.round(square.x), Math.round(square.y), Math.max(1, Math.floor(square.size))]
      const piece = document.createElement('canvas')
      piece.width = piece.height = size
      const pixels = new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height)
      piece.getContext('2d')?.putImageData(pixels, -x0, -y0, x0, y0, size, size)
      const g = canvas.getContext('2d')
      if (g) g.imageSmoothingQuality = 'high'
      g?.drawImage(piece, 0, 0, SIZE, SIZE)
      piece.width = piece.height = 0
    },
    [part, photo, session],
  )
  return <canvas ref={draw} width={SIZE} height={SIZE} className={className} aria-hidden />
}
