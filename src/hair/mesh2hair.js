/**
 * The way into the vendored Mesh2Hair sources (MIT). They are kept exactly as published and do not pass this
 * project's stricter compiler settings, so they are reached through this file, whose types are in mesh2hair.d.ts.
 */
export { createDefaultPipelineConfig } from '../../vendor/mesh2hair/presets.ts'
export { extractIntermediateSurface } from '../../vendor/mesh2hair/stages/1_surfaceExtractor.ts'
export { solveSurfaceFlowField } from '../../vendor/mesh2hair/stages/2_flowFieldSolver.ts'
export { segmentHairVolume } from '../../vendor/mesh2hair/stages/3_regionSegmenter.ts'
export { traceStrandCloud } from '../../vendor/mesh2hair/stages/4_strandTracer.ts'
export { serializeStrandCloudToBlenderOBJ, serializeStrandCloudToJSON } from '../../vendor/mesh2hair/serializers.ts'
export { serializeStrandCloudToAlembicBytes, inspectAlembicGroomArchive } from '../../vendor/mesh2hair/alembicExporter.ts'
export { exportHairCardsGlb, inspectHairCardsGlbBytes } from '../../vendor/mesh2hair/hairCardsExporter.ts'
export { buildUnifiedGroomExportPayload } from '../../vendor/mesh2hair/groomExportContract.ts'
