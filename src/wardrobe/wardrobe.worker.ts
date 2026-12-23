import { serve, type CallContext } from '@/core/rpc'
import type { FormPlan } from './form'
import { Workshop, type GarmentJob, type OutfitJob } from './workshop'

let workshop: Workshop | null = null
const open = (): Workshop => {
  if (!workshop) throw new Error('The wardrobe has no body yet')
  return workshop
}

const handlers = {
  plan: (plan: FormPlan) => {
    workshop = new Workshop(plan)
  },
  outfit: (job: OutfitJob, { check }: CallContext) => open().outfit(job, check),
  garment: (job: GarmentJob) => open().garment(job),
}
export type WardrobeHandlers = typeof handlers

serve(handlers)
