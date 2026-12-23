/** Between handles on the screen and joints in the scene, for the pose editor. */
import { Plane, Raycaster, Vector2, Vector3 } from 'three/webgpu'
import { useAvatar } from '@/avatar/store'
import type { Pose, Side } from '@/body/skeleton'
import type { Vec3 } from '@/core/vec'
import { dragHandle, HANDLES, matchSides, mirror, poseFor, type Handle } from '@/motion'
import { adjustToPose, poseToAdjust } from './changes'
import type { StudioSession } from './session'
import { useStudio } from './state'

export class PoseHandles {
  readonly handles = HANDLES
  private readonly point = new Vector3()
  private readonly normal = new Vector3()
  private readonly ray = new Raycaster()
  private readonly plane = new Plane()
  private readonly cursor = new Vector2()

  constructor(private readonly session: StudioSession) {}

  /** Where a handle is on the canvas, in CSS pixels. Null when it is behind the camera. */
  place({ bone }: Handle, out: { x: number; y: number }): boolean {
    const { stage, view } = this.session
    const p = view.joint(bone, this.point).project(stage.camera)
    if (p.z > 1) return false
    out.x = ((p.x + 1) / 2) * stage.canvas.clientWidth
    out.y = ((1 - p.y) / 2) * stage.canvas.clientHeight
    return true
  }

  /** The point under the cursor at the depth of the handle, in the avatar's space. */
  private under({ bone }: Handle, x: number, y: number): Vec3 | null {
    const { stage, view } = this.session
    const { camera, canvas } = stage
    this.plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(this.normal), view.joint(bone, this.point))
    this.ray.setFromCamera(this.cursor.set((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2), camera)
    const hit = this.ray.ray.intersectPlane(this.plane, this.point)
    return hit && (view.root.worldToLocal(hit).toArray() as Vec3)
  }

  drag(handle: Handle, x: number, y: number, done: boolean): void {
    const target = this.under(handle, x, y)
    if (target) changePose(`pose ${handle.id}`, (pose) => dragHandle(this.session.view.rig, pose, handle.id, target), done)
    else if (done) changePose(`pose ${handle.id}`, (pose) => pose, true)
  }

  /** Moves a handle by a few pixels, for arrow keys. */
  nudge(handle: Handle, dx: number, dy: number): void {
    const at = { x: 0, y: 0 }
    if (this.place(handle, at)) this.drag(handle, at.x + dx, at.y + dy, true)
  }
}

export function changePose(key: string, change: (pose: Pose) => Pose, done = true): void {
  useAvatar.getState().edit(key, ({ motion }) => ({ motion: { ...motion, adjust: poseToAdjust(change(adjustToPose(motion.adjust))) } }), done)
}

/** Freezes the avatar as it stands and hands it over for editing. */
export function startPosing(session: StudioSession): void {
  const { spec, edit } = useAvatar.getState()
  if (spec.motion.clip !== 'pose') {
    const adjust = poseToAdjust(session.pose())
    edit('pose start', ({ motion }) => ({ motion: { ...motion, clip: 'pose', adjust, hands: { l: null, r: null } } }))
  }
  useStudio.setState({ posing: true })
  session.show('full')
}

export const stopPosing = (): void => useStudio.setState({ posing: false })
export const mirrorPose = (): void => changePose('pose mirror', mirror)
export const copySide = (from: Side): void => changePose(`pose copy ${from}`, (pose) => matchSides(pose, from))

export function relax(session: StudioSession): void {
  const pose = poseFor('pose-relaxed', session.view.rig)
  if (pose) changePose('pose relax', () => pose)
}
