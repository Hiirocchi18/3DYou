# Hair

**New (Dec 27, afternoon):**

- Dec 27, 15:12 UTC — **Hair on the skin no longer shines like skin** (`SkinMaterial.ts`). The first centimetre behind the hairline, the scalp between short
  strands, and brows and beard as far as they are a picture on the skin mirrored the lamps of the studio like oily skin: a grey film behind the hairline of 062,
  milky grey clipped hair (102). What the alpha of the skin map marks as hair, and what is far darker than the skin of the face, keeps an eighth of the gloss,
  and its colour stays that of the photo. Seen beside the photo: 062, 102, 602 (unchanged, as it should be). Test in `tests/render/drawnHair.test.ts`. Brows of
  602 are still lighter in the studio than in the photo (0.13 of the forehead instead of 0.08): there the bake takes part of their darkness for shade.

- Dec 27, 15:53 UTC — **The border of the hair is soft** (new `softEdge.ts`, used by `fromPhoto.ts`). Every step that brings strands back to the outline of the photo left them on
  one line, so the hair ended in a dark contour, hard as that of a helmet (404 along the whole forehead, 605, 303). Now the layers of hair at every pixel near the border are
  counted, and only as many strands stay out there as a photo shows: within a millimetre or two against the background, within a centimetre where hair grows out of the skin, and
  there no more than the colours of the photo allow. The others lie further in, each at a depth of its own that changes along its way. What stays before the others at a hairline are
  the first centimetres of the hairs that grow there, a third finer; strands with their root on bare skin before the hairline are gone. Layers of hair 1 to 4 mm before the
  hairline of 404: 1 to 3 before, 0 to 0.2 now. The single hairs that stand off the outline used to be whole wisps that ran beside it like wires; now they are single hairs that
  leave it in a bow of a few centimetres or end there, only against the background. Seen in the browser: 404 (forehead), 605; drawn without a browser: 303. Tests:
  `tests/hair/softEdge.test.ts`, and one in `photo.test.ts` (0.8 layers before the border, 1.9 with the old code). Left: some hairs before the ear and behind it are still a
  little wavy (404), and its dark hook at the ear lobe is unchanged.

**New (Dec 26, noon round, last repairs):**

- The dark brush on the cheek of 504 came only in the browser: clothes lift hair towards the camera of the photo, and the way there was measured for the
  upper back alone. Her head is turned a quarter turn over the shoulder, so hair beside the chin was pushed across the cheek. Now every point has its own
  way to the camera (`Sight` in `skin.ts`, used by `cloth.ts`).
- 303: hair that covers an ear lies on its rim (`overEar.ts`). The grid of distances to the body is too coarse for a rim, so the ear came through as an oval.
- 303: hair on the back of the head was cut where the avatar's head is a little wider than the photo's; it stays now (`onScalp`). A few thin gaps are left.
- Clipped hair (102, 145, 141) is faded at sideburn, ear and nape (`faded` in `scalp.ts`, used by `fromPhoto.ts` and `bake/roots.ts`), the forehead keeps its
  line. The dark block at the left temple of 145 is in the photographed skin, not in the hair.
- The old caches `lab/hin_<key>.bin` are deleted; `build/hair/inputs.ts` makes them again.
- Long hair on top of the head (`rise.ts`): strands went straight up from the scalp and made humps up to 6 cm high (605, 404). They leave the scalp at a slant
  now, stay below the height that the photo shows, and ends that lie on top go below the hair around them.
- Single hairs over the temple (603, 403) go the way of those over the throat: `dropWisps` a second time, for long hair, from the chin up to the brows and only
  well before the ear. Nearer to the ear it tore a gap into the hair, lower it thinned the hair before the throat.
- Tried and taken back: believing dark pixels of thin blond locks less (403). It changed nothing that one sees.
- Left over, worst first: 605 still has a few spikes at the far side of the crown; far ends of 303 fall apart into threads; 161 has a grey clump and closed loops
  before his left ear; light streaks of 604, braids of 058 and the black, comb-like edge of 174 are as before; 404's lock at the ear lobe is not cured for sure;
  hairlines of 062 and 183 were not looked at again.
- `build/hair/quick2.ts` now draws what the view really shows (clothes, guides of the simulation, hair drawn nearer); `EXACT=1` leaves the guides out,
  `PACK=g2` takes the hair of a finished scan. `build/hair/in.sh keys` keeps the input of the hair step, hats included (`lab/g1_input_<key>.bin`).

**New (Dec 26, night round before shipping):**

- Hair at the outline is dense (607 fell apart into single threads): the 48000 strands were used up before the last gaps were closed. `thicken` in
  `finish.ts` may now add 35 % more, and as many strands leave where hair is crowded (`leastCrowded`). Measured by layers of hair per pixel the photo
  shows: fewer than two layers in 6.3 % of them before, 0.6 % now.
- Long locks run out into points (`pointed` in `locks.ts`), and strands that end at the same line differ by up to 3.5 cm (`UNEVEN` in `finish.ts`).
- Braids are round and have grooves between their tresses (`weave` in `bundle.ts`), the photo only gives them its broad colours (`broadColor` in
  `photoColor.ts`). They run back from the hairline: the clearest lines of braids in a photo are their knots, which run across them, so these are
  believed less (`KNOTS` in `fromPhoto.ts`) and the way of combing is `back` (`readComb` in `photoHead.ts`). Every hair of the scalp is drawn into the
  braid next to it (`scalp` in `bundle.ts`), so there are no bare places between them.
- Hair on a chest was nearly black in the studio (605). Its own colour was right: the depth table multiplied the light of a slanted ray as if it had to
  come all the way down from the crown. Now light takes the shallow way out of a lock (`ways` in `StrandMesh.ts`), and the usual gloss is lower.
- Streaks along a strand stay in its own colour (`STREAK` in `groom.ts`), glints, which cross strands, still go (604). Brown hair measured under
  a grey sky is no longer khaki (`dark` in `natural`).
- Strands a little outside the outline of the photo take the colour beside them, not a guess (`BESIDE` in `photoColor.ts`): that was the pale orange
  band on the far side of 601.
- Tufts of short coily hair have heights of their own (`spike` in `regrow.ts`), and hairs at a thin hairline do not wind to dark rings (141).
- Coils and clipped hair have no sheen (`dullness` in `groom.ts`, `DULL` in `StrandMesh.ts`), and black hair that mirrors the sky is not blue in the studio (`natural`).
  Brown hair is strengthened only up to `REDDEST`, or it turns copper (401).
- One strand gets at most `COMPANY` neighbours in `thicken`: 350 of them stood around one short strand beside the temple of 403 like a floating curl.
- Short curls (014) have tufts like coils, and the first hairs of their hairline are short and hardly wind.
- Quick tools: `build/hair/go.sh NAME keys` (grows on the `g1` scans, `PICS=0` without a browser), `build/hair/see.sh out.jpg NAME keys` draws finished
  packs without a browser in seconds, `build/hair/cover.ts` measures layers, `build/hair/tone.ts` own colour by height, `build/scan/hairpic.sh NAME key` browser sheet.

**New (Dec 25, evening round), what changed and why:**

- Dyed hair keeps its hues (`EVEN_DYED`, `dyed` in `groom.ts`, uniform `even` in `StrandMesh.ts`): its usual hue is read from the lit quarter of the
  hair, because the shades of a photo are a dull purple haze, and only 40 % of each strand's hue is replaced by it.
- Short hair has one height (`evenHeight.ts`): strands led through pixels of the outline reach the full height, strands from the scalp only two
  thirds of it (606: 30 against 19 mm). That was the crest on the crown. The lift map also has the height of the crown before and behind the outline.
- Tied hair: the knot is a ball of wound locks, hair is flat at the nape and goes up from there, a loose lock is as long as in the photo
  (`HANGS` in `tracer.ts`), and nobody gets a second knot below a bun that the photo shows on top (`piled` in `photoHead.ts`).
- Hair of a hidden temple falls over it and then goes behind the ear (`DRAPE` in `besideFace.ts`); it was sent back at once and ran level.
- Single hairs over throat and collar are taken out (`wisps.ts`): what has less than 12 % of the neighbours that are usual in this hair.
- A lock that gets thin and see-through is followed to its end (`followLocks` in `photoView.ts`), it used to stop where the mask fell below a half.
- On the crown of long hair the height is made even as well; long hair of the hidden temple is led back and no longer cut to tufts (`trim`).
- A full moustache gets 4200 hairs of its own (`MOUSTACHE` in `photoBeard.ts`), shared out by area it had 1255 of 18420: the skin below it is bare in studio light. What is still grey there is the gloss
  of the skin (`SkinMaterial.ts`: clearcoat, specular and sheen do not know hair), not the hair.
- Clipped hair (102): below the strands the scalp has one colour also where the photo shows it (`inside` in `src/bake/skin.ts`); `settleLight`
  keeps the photo in the photo's light.
- Tools: `build/hair/inputs.ts keys` keeps the input of the hair step (`lab/hin_<key>.bin`), `build/hair/hs.sh keys` grows hair and draws it from six
  sides without a browser (`build/hair/s_hq_<key>.jpg`), `build/hair/hl.sh hq key "90 180"` draws it in the browser, `build/hair/prof.ts` measures height.

**New (Dec 25, 07:10 UTC):**

- Clipped hair (102) is one head of hair: the same short strands everywhere (`cropped` in `fromPhoto.ts`), only the first ones at the
  hairline are fine. Before, the front was a picture on the skin and the rest strands, which showed a border. The scalp painted between
  them is darker than the strands (`BETWEEN` in `src/bake/skin.ts`).
- Hair that is tied at the back (`tied.ts`): combed straight back and a loose lock hangs below the ears. Then all strands run to one place at
  the back of the head and a knot is added there. Of 15 people only 602 has such a lock; short hair combed back (405) has none.
- No olive hair in the studio (`natural` in `groom.ts`): yellow without its red is an error of the measured light (601).
- Hair keeps its height behind the outline that the photo shows (`reach` in `photoHead.ts`), which was meant to take the
  crest from the crown. It does not: 606 still has a bump there in the browser. The height falls from the highest part of the outline to `pole`
  behind it; the outline itself has to be smoother across the crown. 405 was not looked at with it.
- In other light than the photo's the hue of hair is more even (0.75 in `StrandMesh.ts`): the coloured patch at the temple of 606 is
  gone in the browser. 017 keeps a small purple blotch in the fringe in photo light, and in studio light
  his moustache is thin and grey (seen from the front only).
- Very dense places no longer turn black (`PACKED` in `openness.ts`).
- Quick rounds in the scratch folder: `build/hair/ho.sh keys` (hair alone on a `b8` scan, writes `hairq_<key>`) and `build/hair/hs.sh keys` (hair and
  skin, writes `hair_<key>`); both draw the head from six sides without a browser, `build/hair/sj.sh out.jpg keys` puts these together.
- Seen in the browser: 602, 606 and 102, hair and skin on the older `b8` bodies. Left: a paler, browner strip at the hairline of 102 in studio
  light; the loose lock of 602 is much shorter than in the photo, its last changes (shade in the knot, less vivid colour) were not drawn again.
- 603 (long hair, turned head) in the browser: good from the camera. Left: at the far temple strands run level over bare
  skin to the ear, stiff dark hairs stick out below the chin and over the shoulder, and in studio light the red strands are lost in one burgundy.
- Three tests in `tests/hair` (`photo`, `styles`) need up to 41 s on a loaded machine and then pass the limit of 30 s; with a longer limit they pass.
- For whoever owns `src/render/SkinMaterial.ts`: the scalp below clipped hair shines like bare skin. Gloss, clearcoat and sheen should go down
  with `hairline` there.

**New (Dec 25, 02:10 UTC):**

- Short hair colours the skin below it (`undercoat` in `src/bake/roots.ts`, painted in `src/bake/skin.ts`): full and sharp at the forehead, thinning out in
  single dots above ears and nape. Clipped heads (102) are dark all around now, and the bare band around ears of short cuts is filled.
  `behindHairline` is negative before the line (NOWHERE beside hair whose sides are long).
- `levelled` in `openness.ts`: places with many strands no longer swallow all light at their surface (black lumps of 017).
- Short coils and curls stand up and wind in small tufts (`stand` in `tracer.ts`, `short` in `locks.ts`), sides cut short get shorter towards the nape (`faded`).
- The far side of a turned head follows the near side for hairline and sideburn (`clearer` in `hairline.ts`); hairs of a beard on the far
  cheek are no longer cut by what the photo shows in front of them (`farther` in `photoBeard.ts`).
- Beards reach the ear (`face.ts`) and the far cheek is a mirror of the near one (`farther` in `photoBeard.ts`); on the neck the photo still decides.
- Quick rounds in the scratch folder: `lab/hairskin.ts` (hair and skin on a finished scan), `lab/soft.ts` (draws the head from six sides without a
  browser in seconds), `build/hair/build.sh` and `shoot.sh` (many people, gallery pages in `build/gallery/hair`).
- Another pose set at once no longer whips the hair (`JUMP` in `sim.ts`): the standing pictures of 141 had tufts sticking out on one side.
- Beards thin out on the throat and up into the sideburn, and have sparse hairs where the photo shows a thin beard (`where` in `photoBeard.ts`).
- The fade below the hairline goes away with the hair (alpha of the skin texture), so another cut or none shows bare skin there.
- Left: in studio light the clipped hair of 102 is browner and shinier than in the photo, with a step between the strip the photo shows and the rest;
  brown spots on the hidden cheek of 017 (skin texture) and a few loose hairs below his far jaw, his beard is less red in studio light;
  above the ear of 141 half a centimetre was still pale (`AT_LINE` was raised afterwards, not looked at); 161 may have grey hairs before the near ear.
- Not looked at with this code: 402, 207, 174, 183, 066, 302, 501 to 506.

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

**New (Dec 24, final round):** one reason was behind most dots, clouds and torn locks: on their way to rest strands were pushed over
shoulders that stand differently there, and came out beside the photo's hair when posed again.

- `outline.ts` poses every strand (and every braid) once more, looks at it with the photo's camera, and takes what comes out back
  into the hair or behind the body. Only an end that stays outside is cut: cutting at the first place outside threw away hair that
  comes back further down, and left lanes on the back (183) and a hole beside the neck.
- `closeBack` spreads the hair on the back after that, because every later step opened new lanes.
- Colours are painted last, at the place where the strands end up, with the shade that the view will give them there.
- Loose hair below the chin is drawn 2.5 cm nearer to the camera along its line of sight (`ON_TOP` in `skin.ts`). That changes no
  outline, and hair no longer sinks into sweaters and collars. So it is pushed less out of body and cloth and keeps its shape.
- Hair before the top of the shoulders is never pushed backwards (`ridge`).
- The white reflection of `HairMaterial.ts` is half as strong, a third for beards: it made black hair grey and red beards colourless.

- Short and medium hair grows down to where the photo shows it (`trust` in `hairline.ts`): that filled the temple of 014.
- Fewer and shorter flyaways, and tufts that close less at their tips.
- Studio light: the usual hue is 1.3 times as strong (`RICH`), since white reflections take hue away; more of the photo's contrast
  from strand to strand stays (`OWN`). The test about even colour in `cloth.test.ts` limits how far that may go.

**New (Dec 24, 18:30 UTC, after the usage limit):**

- Hair from a photo has 47 points per strand now (`FINE` in `strands.ts`): colours are measured halfway between the 24 points of the
  way as well. With one colour every 1.7 cm neighbours showed the same highlight at different heights: that was the dotted cloud of
  125. `refine` adds the points, `coarse` takes them out again for the groom, and the view draws them (`colors` in `groom.ts` has two
  texels per point). Everybody outside src/hair just sees `points: 47`.
- `pureColor` in `photoColor.ts` takes the wall or the sky out of the colour of hair near the outline.
- `cutStrays` in `outline.ts` is the last step before painting: single hairs that came out again are cut where they leave the hair.
  Wisps stay within 6 mm of the outline; the white dots of 207 were the gaps below wisps 14 mm away.

- In the pose of the photo the simulation moved 40 % of the hair of 125 by more than a centimetre, up over raised shoulders: rings at
  the ends, clouds beside the shoulders, dots along outlines, only in the app and never in tests of the strands alone. `HairSim.know`
  gets the pose of the photo now: near it hair lies exactly where it was measured, and the further a pose is away the less that counts.
- Hair on clothes keeps the light it had before the clothes lifted it (`lit` in `groom.ts`).
- `closeGaps` in `fromPhoto.ts` fills what cutting and laying on the body has opened, also behind a shoulder that is lower than in the photo
  (`hairNeeded` in `outline.ts`). `dropThreads` in `photoView.ts` ignores hair thinner than 5 mm that the matte draws along arms.

- Clothes lift hair towards the camera of the photo (`sightOf`, `pushTowards`), so a thick scarf no longer pushes a lock out of its outline.
- Behind a shoulder that the avatar lacks hair shows only within 3 cm of the photo's hair, 1 cm above clothes.

- Own hue in studio light (`ownColors`, `cast` in `groom.ts`): it is what the photo shows divided by the colour of all light together, not
  by that of one direction. A side without red in its measured light had made the blond hair of 402 copper. In a very warm light, hair
  between blond and red counts as blond (`withoutSun`); clearly red hair stays red. The others keep their hue to a hundredth.

- The same division had made hair orange where the photo does not show it. `Unlit` in `photoColor.ts` works with the hue of all light
  and turns only the finished colours to the light of their side, so what the photo shows still looks exactly as photographed.

**Left:** 303 has a thin patch on the far side of the head, where the avatar's skull is wider than the hair in the photo and strands
are cut short (`trim` in `tracer.ts`, `bareFrom` in `finish.ts`). 302 has lost its long loose lock. 401 to 405 were not looked at.

**Still gives the avatar away (Dec 24):**

1. Skin below thin parts of a beard is blotchy in studio light (`src/bake/even.ts`).
2. 014: light skin shows between the hairs at the hairline in studio light, it comes from the skin texture.

3. Repaired (18:20 UTC): sleek long hair (183) was taken for clipped hair, because it never passes the outline of the head. Now hair that hangs down
   decides (`HANGS` in `photoHead.ts`), test "tells hair that is combed flat from clipped hair".

**Good to know**

- `poseStrands` measures the way along each strand, so it poses the short pieces of braids wrongly. The view does it right.
- Single exposures look dotted; judge pictures with 8 exposures or more.

**New (Dec 27, morning, last round):**

- The top of long hair has one smooth surface (`smoothTop` in `rise.ts`, last step before the colours): where the outline of the photo crosses the crown strands reached up to it and those before and behind stayed lower,
  a fin on the crown from the side (404, 605) with loops hanging free above the forehead (605).
- Curls do not wind in a sideburn (`sideburn` in `scalp.ts`, 161: closed loops before the ear).
- The thin ends of light hair are as light as the rest of it in the studio (`ENDS` in `groom.ts`, 403: brown like fur in front of a dark coat).
- `build/looks/hh.sh NAME keys` grows hair, packs it as `lab/NAME_<key>.pack` and draws it from four sides without a browser.
