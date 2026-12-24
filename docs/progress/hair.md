# Hair

**Works:** strands grown from the photo, kinds of hair read from the photo (straight, wavy, curly, coily, braids, locs), growing
them again as another kind (`src/hair/regrow.ts`, chooser in the Hair tab), soft hairline together with the hair painted in the
skin, colours taken from the photo and freed of its light, beards, catalogue, physics, export.

**New (Dec 24, second round):** `photoReach.ts` finds the hair that shows again beside arms and waist and that the networks
took for background or clothes. It decides how long hair is behind the back (`photoCut.ts`), and strands hang there without
coming out beside the body (`Tracer.keepBehind`, `BodyField.pushBack`). 183 reaches the waist now.

Beards have their own colour now, measured hair by hair and freed of the light (`beardColor.ts`); they end where the photo
shows the neck again and keep more light in studio light (`short` in `HairMaterial.ts`). 017, 141 and 145 are good.

**In the middle of:** ends of long hair on shoulders and cloth.

**Still gives the avatar away (Dec 24):**

1. 174, 058: strands reach the gap below the arm, but the clothes of the avatar are about a centimetre wider there than in the
   photo and hide them. The outline of the clothes seems to include the hair (not our part).
2. Skin below thin parts of a beard is blotchy in studio light (`src/bake/even.ts`, the lead works on it).
3. Ragged, dotted ends where hair lies on shoulders (174, 125, 000, 207).
4. 125: the side in the shade is noisy and olive in studio light.
5. 207: stray dark dots around the outline.

**Good to know**

- `poseStrands` measures the way along each strand, so it poses the short pieces of braids wrongly. The view does it right.
- Single exposures look dotted; judge pictures with 8 exposures or more.
