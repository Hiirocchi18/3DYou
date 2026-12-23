export interface StillOptions {
  width: number
  height: number
  transparent?: boolean
  /** Exposures to average. Fewer are faster, for thumbnails. */
  exposures?: number
  /** Milliseconds after which no further exposure begins. */
  patience?: number
}
export interface RecordOptions {
  seconds: number
  fps?: number
}

/** Copies the canvas, lets the caller put everything back, and then encodes the copy as PNG. */
export function pictureBlob(canvas: HTMLCanvasElement, width: number, height: number, restore: () => void): Promise<Blob> {
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  const context = copy.getContext('2d')
  if (!context) throw new Error('There is not enough memory for a picture of this size. Choose a smaller one.')
  context.drawImage(canvas, 0, 0, width, height)
  restore()
  return new Promise((resolve, reject) =>
    copy.toBlob((blob) => {
      copy.width = copy.height = 0
      if (blob) resolve(blob)
      else reject(new Error('The picture could not be saved. Choose a smaller size.'))
    }, 'image/png'),
  )
}

const FORMATS = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4']

export function recordCanvas(canvas: HTMLCanvasElement, { seconds, fps = 30 }: RecordOptions, onProgress?: (share: number) => void): Promise<Blob> {
  const type = typeof MediaRecorder === 'undefined' ? undefined : FORMATS.find((f) => MediaRecorder.isTypeSupported(f))
  if (!type || !canvas.captureStream) return Promise.reject(new Error('This browser cannot record video. Current versions of Chrome, Edge, Firefox and Safari can.'))
  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(fps)
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.min(24e6, Math.max(6e6, canvas.width * canvas.height * fps * 0.14)) })
    const parts: Blob[] = []
    const started = performance.now()
    const timer = window.setInterval(() => {
      const share = (performance.now() - started) / 1000 / seconds
      onProgress?.(Math.min(1, share))
      if (share >= 1 && recorder.state !== 'inactive') recorder.stop()
    }, 100)
    const end = () => {
      window.clearInterval(timer)
      stream.getTracks().forEach((track) => track.stop())
    }
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data)
    }
    recorder.onerror = () => {
      end()
      reject(new Error('Recording stopped because of an error in the browser.'))
    }
    recorder.onstop = () => {
      end()
      resolve(new Blob(parts, { type: type.split(';')[0] }))
    }
    recorder.start(500)
  })
}
