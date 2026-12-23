import { uniform } from 'three/tsl'

/**
 * Changes with every one of the pictures that are averaged while nothing moves. Whatever is dithered (hair, lashes,
 * edges of cloth) mixes it into its pattern, so that the average has smooth edges. It is 0 in moving pictures.
 */
export const grain = uniform(0)
