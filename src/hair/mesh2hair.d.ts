import type { Object3D } from 'three'
import type { AnalyzedSurface, GroomCoordinateSpace, Mesh2HairPipelineConfig, SegmentedHairVolume, SourceMeshFrame, TracedStrandCloud } from '@vendor/mesh2hair/types'

export type { TracedStrandCloud, SourceMeshFrame } from '@vendor/mesh2hair/types'

/** The surface before its flow is solved. */
interface RawSurface {
  normalizationScale: number
}
interface ExportOptions {
  coordinateSpace?: GroomCoordinateSpace
  sourceMeshFrame?: SourceMeshFrame | null
  sourceName?: string
  physicalFiberDiameterMm?: number
}

export function createDefaultPipelineConfig(): Mesh2HairPipelineConfig
export function extractIntermediateSurface(root: Object3D, name?: string, targetHeight?: number): RawSurface
export function solveSurfaceFlowField(surface: RawSurface): AnalyzedSurface
export function segmentHairVolume(surface: AnalyzedSurface, config: Mesh2HairPipelineConfig['segmentation']): SegmentedHairVolume
export function traceStrandCloud(surface: AnalyzedSurface, volume: SegmentedHairVolume, config: Mesh2HairPipelineConfig['trace']): TracedStrandCloud

export function serializeStrandCloudToAlembicBytes(cloud: TracedStrandCloud, options?: ExportOptions): Uint8Array<ArrayBuffer>
export function inspectAlembicGroomArchive(bytes: Uint8Array): object
export function serializeStrandCloudToBlenderOBJ(
  cloud: TracedStrandCloud, volume: null, space: GroomCoordinateSpace, name: string, groups: null, transform: null, target: null, targetFrame: undefined, anchors: null, frame: SourceMeshFrame,
): string
export function serializeStrandCloudToJSON(
  cloud: TracedStrandCloud, surface: null, most: number, volume: null, space: GroomCoordinateSpace, width: number, groups: null, transform: null, options: ExportOptions,
): object
export function buildUnifiedGroomExportPayload(cloud: TracedStrandCloud, options?: ExportOptions): object
export function exportHairCardsGlb(
  cloud: TracedStrandCloud, payload: object, options?: { sourceName?: string; sourceMeshFrame?: SourceMeshFrame | null; config?: { targetCardCount?: number; atlasSize?: 512 | 1024 | 2048; lengthSegments?: number } },
): { glbBytes: Uint8Array<ArrayBuffer> }
export function inspectHairCardsGlbBytes(bytes: Uint8Array): object
