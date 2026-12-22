/** Small vector and quaternion helpers on plain tuples. Quaternions are [x, y, z, w]. */

export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
export const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
/** The part of v at right angles to the unit vector y, normalised. */
export const across = (v: Vec3, y: Vec3): Vec3 => unit(sub(v, mul(y, dot(v, y))))
/** Smooth 0..1 ramp for x in 0..1. */
export const ease = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

export const qIdentity = (): Quat => [0, 0, 0, 1]
export const qMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
/** Inverse of a unit quaternion. */
export const qInv = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]
export const qUnit = (q: Quat): Quat => {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}
export const qDot = (a: Quat, b: Quat) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
export const rotate = (q: Quat, v: Vec3): Vec3 => {
  const [x, y, z, w] = q
  const tx = 2 * (y * v[2] - z * v[1])
  const ty = 2 * (z * v[0] - x * v[2])
  const tz = 2 * (x * v[1] - y * v[0])
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx]
}
export const qAxis = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2)
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]
}
/** Rotation vector (axis times angle) to quaternion. */
export const qFromVector = (v: Vec3): Quat => {
  const angle = len(v)
  if (angle < 1e-9) return qUnit([v[0] / 2, v[1] / 2, v[2] / 2, 1])
  return qAxis(mul(v, 1 / angle), angle)
}
export const qToVector = (q: Quat): Vec3 => {
  const s = q[3] < 0 ? -1 : 1
  const l = Math.hypot(q[0], q[1], q[2])
  if (l < 1e-9) return [2 * s * q[0], 2 * s * q[1], 2 * s * q[2]]
  const angle = 2 * Math.atan2(l, s * q[3])
  return [(q[0] / l) * angle * s, (q[1] / l) * angle * s, (q[2] / l) * angle * s]
}
export const slerp = (a: Quat, b: Quat, t: number): Quat => {
  let d = qDot(a, b)
  const s = d < 0 ? -1 : 1
  d *= s
  let wa = 1 - t
  let wb = s * t
  if (d < 0.99995) {
    const angle = Math.acos(d)
    const sin = Math.sin(angle)
    wa = Math.sin((1 - t) * angle) / sin
    wb = (s * Math.sin(t * angle)) / sin
  }
  return qUnit([a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb, a[3] * wa + b[3] * wb])
}
/** Angle between two rotations, in radians. */
export const qAngle = (a: Quat, b: Quat) => 2 * Math.acos(Math.min(1, Math.abs(qDot(a, b))))
/** Shortest rotation that takes unit vector a to unit vector b. */
export const qBetween = (a: Vec3, b: Vec3): Quat => {
  const d = dot(a, b)
  if (d < -0.999999) {
    const helper = cross(Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0], a)
    return qAxis(unit(helper), Math.PI)
  }
  const c = cross(a, b)
  return qUnit([c[0], c[1], c[2], 1 + d])
}
/** Quaternion of the frame whose axes are the orthonormal vectors x, y and z. */
export const qBasis = (x: Vec3, y: Vec3, z: Vec3): Quat => {
  const trace = x[0] + y[1] + z[2]
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1)
    return qUnit([(y[2] - z[1]) * s, (z[0] - x[2]) * s, (x[1] - y[0]) * s, 0.25 / s])
  }
  if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2])
    return qUnit([0.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s])
  }
  if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2])
    return qUnit([(y[0] + x[1]) / s, 0.25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s])
  }
  const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1])
  return qUnit([(z[0] + x[2]) / s, (z[1] + y[2]) / s, 0.25 * s, (x[1] - y[0]) / s])
}
/** Splits q into swing * twist, where twist turns about the unit axis. */
export const swingTwist = (q: Quat, axis: Vec3): { swing: Quat; twist: Quat } => {
  const p = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2]
  const l = Math.hypot(p, q[3])
  const twist: Quat = l < 1e-9 ? qIdentity() : [(axis[0] * p) / l, (axis[1] * p) / l, (axis[2] * p) / l, q[3] / l]
  return { swing: qMul(q, qInv(twist)), twist }
}
/** Writes a column-major 4x4 matrix (three.js order) for rotation q, translation p. */
export const writeMatrix = (q: Quat, p: Vec3, out: Float32Array | number[], at = 0): void => {
  const [x, y, z, w] = q
  out[at] = 1 - 2 * (y * y + z * z)
  out[at + 1] = 2 * (x * y + z * w)
  out[at + 2] = 2 * (x * z - y * w)
  out[at + 3] = 0
  out[at + 4] = 2 * (x * y - z * w)
  out[at + 5] = 1 - 2 * (x * x + z * z)
  out[at + 6] = 2 * (y * z + x * w)
  out[at + 7] = 0
  out[at + 8] = 2 * (x * z + y * w)
  out[at + 9] = 2 * (y * z - x * w)
  out[at + 10] = 1 - 2 * (x * x + y * y)
  out[at + 11] = 0
  out[at + 12] = p[0]
  out[at + 13] = p[1]
  out[at + 14] = p[2]
  out[at + 15] = 1
}
