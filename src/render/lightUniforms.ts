import { Color, Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'

/** Values that the light set decides and every material of the avatar reads. One object per stage. */
export function createLightUniforms() {
  return {
    /** World directions towards the main light and the light behind the avatar. */
    keyDir: uniform(new Vector3(0.45, 0.35, 0.82).normalize()),
    keyColor: uniform(new Color(1, 1, 1)),
    keyStrength: uniform(1),
    backDir: uniform(new Vector3(-0.5, 0.4, -0.8).normalize()),
    backColor: uniform(new Color(1, 1, 1)),
    backStrength: uniform(0),
    /** 1 when the light of the photo is reproduced: only colour times measured light, nothing added. */
    photo: uniform(0),
  }
}
export type LightUniforms = ReturnType<typeof createLightUniforms>
