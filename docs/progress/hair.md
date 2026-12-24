# Hair

**Works:** strands grown from the photo, kinds of hair read from the photo (straight, wavy, curly, coily, braids, locs), growing
them again as another kind (`src/hair/regrow.ts`, chooser in the Hair tab), soft hairline together with the hair painted in the
skin, colours taken from the photo and freed of its light, beards, catalogue, physics, export.

**New (Dec 24, second round):** `photoReach.ts` finds the hair that shows again beside arms and waist and that the networks
took for background or clothes. It decides how long hair is behind the back (`photoCut.ts`), and strands hang there without
coming out beside the body (`Tracer.keepBehind`, `BodyField.pushBack`). 183 reaches the waist now.

**In the middle of:** getting the locks below the arm (174, 058) onto the avatar, then the list below from the top.

**Still gives the avatar away (Dec 24):**

1. 174, 058: hair below the arm is found in the photo, but few strands get there.
2. 017: the red-brown beard gets black strands; in studio light it looks like grey stubble with black dots.
3. Ragged, dotted ends where hair lies on shoulders (174, 125, 000, 207).
4. 125: the side in the shade is noisy and olive in studio light.
5. 207: stray dark dots around the outline.

**Good to know**

- `poseStrands` measures the way along each strand, so it poses the short pieces of braids wrongly. The view does it right.
- Single exposures look dotted; judge pictures with 8 exposures or more.
