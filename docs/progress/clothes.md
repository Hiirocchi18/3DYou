# Clothes

**Works:** shells of the clothes in the photo, textures with the cloth's own colour, the light of the photo in a map of its own
(`SurfaceMaps.light`, saved with the scan), stripes that run on around the limbs, closed skirts, calm backs. Torn jeans keep their holes, white
threads and frayed rims (`fray.ts`: every pixel decides there; alpha 64 = hole over which the mesh goes on). Hands in front of a
thigh no longer turn jeans into a skirt (141 has legs again), a bit of a top that an arm cuts off stays the top.

**In the middle of:** the light at grazing places (`glow.ts`).

**Still gives the avatar away (Dec 24):**

1. 141: the thigh on the left is darker than in the photo. A last check that every dressed limb is
   dressed is still missing.
2. 058: red bits of the sleeve stripes on the chest; the right sleeve is cut short; the collar ends too early.
3. 145: the flap on the right ends straight at the top of the leg, the hem should hang lower.
4. 066: under the hem the pale shorts of the base layer show: src/render/BaseLayer.ts would have to go dark under skirts (not my file).
5. 183: a strap shows through the upper arm; a slit where the arm hid the top; stain on the thigh.
6. 174: a shoulder strap ends in a spike instead of running over the shoulder.
7. 000: the skirt is missing where the bag hid it.
8. 017: a notch of skin beside the collar and at the cuff; white marks at the fly; hem cut straight.
9. 014: pale patches of the bag strap on the shoulder.
10. 125: pink shadow of the hand left on the white top.
11. 207: grey patches on the shoulders under hair and strap.

**Good to know**

- When `findGarments` sees a skirt over trousers, everything after it goes wrong. `hemOf` decides that; look there first when legs
  look odd.
- `rename` in `borders.ts` may only take small highlights from a garment: what crossed arms cut off is large.
- Dark cloth is tinted at its edges by the sky or a wall. That is no stripe: `crispness` in `stripe.ts` tells them apart.
- Trunk and legs meet at shared points of the mesh; `seamOf` says which column follows which.
- The tube of a skirt may only take the width of the photo a hand below its seam (`BLEND` in `skirt.ts`): right at the seam the cloth folded over and looked torn.
- Hair hides collars: `neckline` in `back.ts` goes on from where skin meets cloth, and rises to the shoulder seam before the armhole.
- Both sleeves of a garment are equally wide, tights lie on the leg: `slim` in `shape.ts`.
- A lamp can bleach half a jacket until it looks like the shirt. If a corner of the pale part lies in the shade, `dye.ts` looks for the cloth of that corner elsewhere.
- Shade with a sharp border needs a filter that keeps borders (`guided` in `dye.ts`), or pale and dark lines run along it. Only strong blue counts as indigo that fades; grey-blue is just bluer in the shade.
- The garment that hangs too far out hides what lies below it in the wardrobe (`press`), so a wrong skirt makes legs vanish.
