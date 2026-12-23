import { describe, expect, it } from 'vitest'
import { averageShape } from '@/body/BodyModel'
import { Form, formPlan } from '@/wardrobe/form'
import { cutDesign, type DesignId } from '@/wardrobe/humanoit'
import { loadBody } from './setup'

describe('humanoit builders', () => {
  it('cut every design on our body', async () => {
    const model = await loadBody()
    const form = new Form(formPlan(model), model.shape(averageShape()))
    for (const id of ['tourTee', 'knitCrew', 'hoodie', 'motoJacket', 'cargo', 'cutoff', 'plaidMini', 'slipDress', 'plaidDress', 'highTops', 'boots', 'eyeletBelt', 'pendant'] as DesignId[]) {
      const cut = await cutDesign(id, form)
      const heights = cut.positions.filter((_, i) => i % 3 === 1)
      expect(heights.every((y) => y > -0.15 && y < 1.9), id).toBe(true)
      expect(cut.positions.length).toBeGreaterThan(1000)
    }
  })
})
