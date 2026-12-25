/**
 * What the camera wrote into the file about its lens. Knowing the focal length makes the proportions of near and
 * far parts of the body right.
 */

/** Long side in millimetres of the frame that the "35 mm equivalent" refers to, for 3:2 and for 4:3 sensors. */
const LONG_SIDE = { classic: 36, compact: 34.6 }
const EXIF_IFD = 0x8769
const FOCAL_35 = 0xa405
/** The real focal length in millimetres, and how many pixels the sensor has to an inch or a centimetre. */
const FOCAL = 0x920a
const DENSITY = 0xa20e
const DENSITY_UNIT = 0xa210
/** Long sides of sensors, in millimetres, for which the real focal length is believed: from large compact cameras to the classic frame. */
const SENSORS = [12, 45]
const WIDTH = 0xa002
const HEIGHT = 0xa003

/** The TIFF block inside a JPEG, PNG or WebP file. */
function tiffOf(file: DataView): DataView | null {
  const text = (at: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => file.getUint8(at + i)))
  const part = (at: number, size: number) => {
    const skip = size > 6 && text(at, 4) === 'Exif' ? 6 : 0
    return new DataView(file.buffer, file.byteOffset + at + skip, size - skip)
  }
  if (file.byteLength < 16) return null
  if (file.getUint16(0) === 0xffd8) {
    for (let at = 2; at + 4 < file.byteLength; ) {
      const marker = file.getUint16(at)
      // image data begins: no more headers
      if (marker >> 8 !== 0xff || marker === 0xffda) return null
      const size = file.getUint16(at + 2)
      if (marker === 0xffe1 && at + 2 + size <= file.byteLength && text(at + 4, 4) === 'Exif') return part(at + 4, size - 2)
      at += 2 + size
    }
  } else if (file.getUint32(0) === 0x89504e47) {
    for (let at = 8; at + 12 < file.byteLength; ) {
      const size = file.getUint32(at)
      if (text(at + 4, 4) === 'eXIf' && at + 8 + size <= file.byteLength) return part(at + 8, size)
      at += 12 + size
    }
  } else if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    for (let at = 12; at + 8 < file.byteLength; ) {
      const size = file.getUint32(at + 4, true)
      if (text(at, 4) === 'EXIF' && at + 8 + size <= file.byteLength) return part(at + 8, size)
      at += 8 + size + (size & 1)
    }
  }
  return null
}

function numbersOf(tiff: DataView): Map<number, number> {
  const out = new Map<number, number>()
  const little = tiff.getUint16(0) === 0x4949
  const read = (at: number, depth: number) => {
    const count = tiff.getUint16(at, little)
    for (let i = 0; i < count; i++) {
      const entry = at + 2 + i * 12
      const tag = tiff.getUint16(entry, little)
      // short and long whole numbers, and fractions
      const type = tiff.getUint16(entry + 2, little)
      const at4 = () => tiff.getUint32(entry + 8, little)
      const value = type === 3 ? tiff.getUint16(entry + 8, little) : type === 4 ? at4() : type === 5 && at4() + 8 <= tiff.byteLength ? tiff.getUint32(at4(), little) / tiff.getUint32(at4() + 4, little) : null
      if (value === null) continue
      if (tag === EXIF_IFD && depth < 1) read(value, depth + 1)
      else out.set(tag, value)
    }
  }
  read(tiff.getUint32(4, little), 0)
  return out
}

/** Focal length against the longer side of the sensor. Many large cameras only write the real one, and how fine their pixels are. */
function againstSensor(tags: Map<number, number>, { long, short }: { long: number; short: number }): number | null {
  const focal = tags.get(FOCAL_35)
  if (focal) return focal / (Math.abs(long / short - 1.5) < 0.02 ? LONG_SIDE.classic : LONG_SIDE.compact)
  const [real, density] = [tags.get(FOCAL), tags.get(DENSITY)]
  if (!real || !density) return null
  const sensor = (long / density) * (tags.get(DENSITY_UNIT) === 3 ? 10 : 25.4)
  return sensor > SENSORS[0] && sensor < SENSORS[1] ? real / sensor : null
}

/** Focal length as a multiple of the picture's longer side, or null when the file does not tell. */
export function focalOf(bytes: ArrayBuffer, width: number, height: number): number | null {
  try {
    const tiff = tiffOf(new DataView(bytes))
    if (!tiff) return null
    const tags = numbersOf(tiff)
    const long = Math.max(width, height)
    const short = Math.min(width, height)
    const [w, h] = [tags.get(WIDTH) ?? width, tags.get(HEIGHT) ?? height]
    const taken = { long: Math.max(w, h), short: Math.min(w, h) }
    const equivalent = againstSensor(tags, taken)
    if (!equivalent || equivalent < 0.28 || equivalent > 11) return null
    // cut in an editor: the lens still belongs to the whole picture
    const cropped = Math.abs(long / short / (taken.long / taken.short) - 1) > 0.01 && taken.long > long
    return cropped ? (equivalent * taken.long) / long : equivalent
  } catch {
    // broken headers do not make a photo unusable
    return null
  }
}
