/** Files that somebody drags onto the page or pastes into it. Without this the browser would leave the page and show the file instead. */
import { useEffect, useEffectEvent, useState } from 'react'

const withFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes('Files'))

/** Listens on the whole page, because a file that misses its place still counts. A pasted picture counts as well. Returns what lies under the file while it hovers. */
export function useDrops(onDrop: (file: File, at: Element | null) => void): Element | null {
  const [under, setUnder] = useState<Element | null>(null)
  const dropped = useEffectEvent(onDrop)
  useEffect(() => {
    const place = (e: DragEvent) => (e.target instanceof Element ? e.target : document.body)
    const over = (e: DragEvent) => {
      if (!withFiles(e)) return
      e.preventDefault()
      setUnder(place(e))
    }
    const leave = () => setUnder(null)
    const drop = (e: DragEvent) => {
      setUnder(null)
      if (!withFiles(e)) return
      e.preventDefault()
      const file = e.dataTransfer?.files[0]
      if (file) dropped(file, place(e))
    }
    const paste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0]
      if (!file) return
      e.preventDefault()
      dropped(file, document.activeElement)
    }
    window.addEventListener('paste', paste)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('paste', paste)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])
  return under
}

/** What a file that lands in the page is for. A project looks like nothing else; everything else is taken for a photo. */
export const isProjectFile = (file: Pick<File, 'name'>): boolean => /\.3dyou$/i.test(file.name)
