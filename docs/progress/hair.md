# Hair

**Works:** strands grown from the photo, kinds of hair read from the photo (straight, wavy, curly, coily, braids, locs), growing
them again as another kind (`src/hair/regrow.ts`, chooser in the Hair tab), soft hairline together with the hair painted in the
skin, colours taken from the photo and freed of its light, beards, catalogue, physics, export.

**New (Dec 24, second round):** `photoReach.ts` finds the hair that shows again beside arms and waist and that the networks
took for background or clothes. It decides how long hair is behind the back (`photoCut.ts`), and strands hang there without
coming out beside the body (`Tracer.keepBehind`, `BodyField.pushBack`). 183 reaches the waist now.

Beards have their own colour now, measured hair by hair and freed of the light (`beardColor.ts`); they end where the photo
shows the neck again and keep more light in studio light (`short` in `HairMaterial.ts`). 017, 141 and 145 are good.

Long hair lies on the clothes of the scan (`cloth.ts`), so 066's lock runs over the shoulder and not through the sweater.
Strands keep their width until the last centimetres and tufts close to a point, which ended the dotted fringe.
In other light broad shade of the photo is taken out of the hair's own colour and streaks stay (`ownColors` in `groom.ts`);
light hair passes light on into its depth (`HairMaterial.ts`). 125 and 000 are even now in studio light.

Between two locks the inside of the hair gets the light of the side it is seen from (`StrandMesh.ts`), and only strands near
the outside count as cover (`DEEP` in `finish.ts`): the dark holes of 066 and the dots of 207 are gone.

Photo light was measured for all twelve on the hair of the photo: usual brightness (L*) within 4 and hue within 2 of the photo.
Braids are lifted onto clothes as a whole (`liftBraids`).

The simulation knows the clothes too (`ClothLayer`), so hair stays on them in every pose; from behind it used to sink in.
Regrown kinds: long waves and curls are visible, coily hair stands out from the head, braids and locs cover the whole scalp.

**New (Dec 24, last round):** hair lies on what is worn NOW: `HairView.setGarments(garments)`, called by the studio after each
fitting and by the scan page. The worker compares the old and the new clothes at the hair (`sameFor`) and answers at once when
nothing changed there.

Whatever the photo's camera sees of the strands has the colour of the photo there, however deep it was expected (`frontOf` in
`photoColor.ts`); before, guessed dark strands showed beside the face and at the nape. Close by, ribbons get curved halves
between their points (`CURVED` in `StrandMesh.ts`), so the outline shows no corners.

Hair beside the face hangs at the ear from the start (`hangBack` in `besideFace.ts` corrects the measured distance), slivers of hair
on the rim of the neck hang behind it, long hairs before a hidden ear are left out. So nothing crosses throat or cheek from the
side any more (183, 058). Strands outside the photo's outline are tucked in (`tuckIn` in `finish.ts`). Hair that the photo does not
show is as light as what it shows (the back of 066 was acid yellow, the back of 207 grey).

Movement (`sim.ts`): the shape that the hair is drawn to stays outside the body itself, pieces keep their direction (`SHAPE`), a push
out of skin or cloth gives no speed. The largest jump of a point from frame to frame in the walk of 183 went from 17 cm to 1 cm.
After a pause of more than 0.4 s hair starts at rest. Strands of the crown that only have their root at the rim of a wide triangle
no longer count as braids (`groom.ts`), so the hair of 066 lies on the turtleneck, and `layOnCloth` lifts every strand twice.

Hair that hangs behind a raised arm or a turned shoulder in the photo goes over the shoulder to the back at rest (`behindBody.ts`);
before, 183 had a thin patch of it on arm and chest.

**In the middle of:** looking at all twelve new scans (lab/qa_*.pack) from all sides, then regrown kinds, catalogue, movement.

**Still gives the avatar away (Dec 24):**

1. 174, 058: strands reach the gap below the arm, but the clothes of the avatar are about a centimetre wider there than in the
   photo and hide them. The outline of the clothes seems to include the hair (not our part).
2. Skin below thin parts of a beard is blotchy in studio light (`src/bake/even.ts`, the lead works on it).
3. 174: a few dots near the outline on one side.
4. 302 and 303 are not checked yet. 014: light skin shows between the hairs at the hairline in studio light, it comes from the skin
   texture. 058: the end of one braid curls up on the shoulder.

**Good to know**

- `poseStrands` measures the way along each strand, so it poses the short pieces of braids wrongly. The view does it right.
- Single exposures look dotted; judge pictures with 8 exposures or more.
