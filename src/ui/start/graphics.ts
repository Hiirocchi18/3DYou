import { useEffect, useState } from 'react'

/** Whether this browser can draw the avatar at all. Asked on the start page, because a photo takes minutes to measure. */
export async function canDraw(): Promise<boolean> {
  try {
    const context = document.createElement('canvas').getContext('webgl2')
    if (context) {
      // browsers allow only a few of them at a time
      context.getExtension('WEBGL_lose_context')?.loseContext()
      return true
    }
    return !!(await navigator.gpu?.requestAdapter())
  } catch {
    return false
  }
}

/** False once it is known that nothing can be drawn here. */
export function useCanDraw(): boolean {
  const [can, setCan] = useState(true)
  useEffect(() => {
    let here = true
    void canDraw().then((yes) => here && setCan(yes))
    return () => {
      here = false
    }
  }, [])
  return can
}
