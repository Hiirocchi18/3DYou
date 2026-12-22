import { BufferAttribute, BufferGeometry, DetachedBindMode, Bone, Matrix4, Skeleton, SkinnedMesh, type Material } from 'three/webgpu'
import type { RigMesh } from '@/avatar/types'
import { SKIN_BONE_COUNT } from '@/body/skeleton'

/**
 * Skinning matrices computed by the body module, handed to three.js as they are. The 56 bone objects only
 * exist because the skinning shader asks for their number.
 */
export class PoseSkeleton extends Skeleton {
  constructor() {
    super(
      Array.from({ length: SKIN_BONE_COUNT }, () => new Bone()),
      Array.from({ length: SKIN_BONE_COUNT }, () => new Matrix4()),
    )
    super.update()
  }

  /** 56 column-major matrices, written by AvatarView.apply. */
  get matrices(): Float32Array<ArrayBuffer> {
    return this.boneMatrices as Float32Array<ArrayBuffer>
  }

  override update(): void {}
}

const IDENTITY = new Matrix4()

/** A mesh that follows the avatar's skeleton. */
export function rigged(geometry: BufferGeometry, material: Material, skeleton: Skeleton, name: string): SkinnedMesh {
  const mesh = new SkinnedMesh(geometry, material)
  mesh.name = name
  mesh.bindMode = DetachedBindMode
  mesh.bind(skeleton, IDENTITY)
  // bounds of the rest pose say nothing about the posed mesh
  mesh.frustumCulled = false
  mesh.castShadow = true
  mesh.receiveShadow = true
  return mesh
}

export function rigGeometry(mesh: RigMesh): BufferGeometry {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(mesh.uvs, 2))
  geometry.setAttribute('skinIndex', new BufferAttribute(mesh.bones, 4))
  geometry.setAttribute('skinWeight', new BufferAttribute(mesh.weights, 4))
  geometry.setIndex(new BufferAttribute(mesh.indices, 1))
  return geometry
}
