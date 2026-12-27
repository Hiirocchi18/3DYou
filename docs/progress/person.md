# Body, pose, face and skin

**Works:** body and face fitted to the photo, crossed arms read with the help of the hands, skin with the photo's light in a map of
its own, eyes, lashes, lips, plausible own colours under any other light.

**Still gives the avatar away (Dec 24):**

1. *(in work)* Glasses are a 3D object traced from the photo now (`src/fit/glasses.ts`, `src/bake/glasses.ts`). Still to do: arms go under
   hair that hangs over them, catalogue glasses with the new lenses, a fallback when tracing fails, wire frames.
2. The half of a turned face that the camera did not see is crumpled (303, 404, 405, 402).
3. *(in work)* Dark brown eyes look light olive in studio light (125, 058, 145, 183), and whites too grey against the skin.
4. *(in work)* Teeth of a smile were grey-brown (404); see the step of 13:05.
5. 141: small red dots on nose and brow, and one half of the beard is thinner than in the photo.

**Steps**

- Dec 24, 03:20 UTC — Beards keep their colour in every light (checked on 017 141 145 161). Single hairs around a beard were taken for a
  shadow, which pulled the whole beard into the shade; now dark skin beside a beard counts as hair (`STUBBLE` in `shadows.ts`). The hue of
  brows and beards is read from the photo per lightness, and never bluer than a mixture of skin and grey hair (`hairTone` in `even.ts`).
  Lips under a moustache have the contrast of the photo again (145: −1.09, photo −1.14, before −0.33).
- Dec 24, 03:50 UTC — Brows are found by their darkness (`src/bake/brows.ts`), because the landmarks miss arches; checked on the photos of
  eleven people. Hair is judged against the skin beside it, so a brow in a patch of sun is dark. The CC0 skins had make-up painted into
  their faces (dark lids, light foreheads), which every scan inherited: `src/bake/neutral.ts` evens that out before a photo is compared
  with them. Light spots smaller than a mole go. Tests: `tests/bake/{brows,neutral,even}.test.ts`.
- Dec 24, 04:15 UTC — Mouths. `src/photo/teeth.ts` reads from the photo how far upper and lower teeth reach into an opening of a few pixels.
  `src/fit/lips.ts` lets closed lips meet in the dark line between them (the landmarks always leave a gap). `src/fit/mouth.ts` turns an open
  mouth into expression, so that the face at rest has closed lips, closes the slits in the corners, and puts both rows of teeth where they
  were seen. The lines over the lips are in `src/body/mouth.ts`. Looked at on 161 066 141 058 000 174: closed mouths have no black slits any
  more, open ones show the teeth of the photo. Tests: `tests/photo/teeth.test.ts`, `tests/fit/mouth.test.ts`. The new parts are used by the
  builder, but the stored scans of the lab are still made without them.
- Dec 24, 04:35 UTC — Light and colours in the mouth. `src/render/mouthLight.ts` works out how much light gets in between the lips (and
  between the rows of teeth to the tongue) from the live positions, for teeth, tongue and the skin inside the cheeks; what bounces off the
  walls is red. The scan measures teeth and the dark between them against that light (`shade.mouth`, `shade.deep`), so the photo's light
  shows the colours of the photo and studio light shows plain teeth. Teeth were made again (`tools/lib/teeth.ts`): rounder crowns that touch
  each other, enamel from neck to edge, shade between neighbours. The dark seam between the lips stays out of the lips' own colour
  (`seamOf` in `seen.ts`). Everything about the mouth of the base mesh is in `src/body/mouth.ts`. Tests: `tests/render/mouth.test.ts`.
- Dec 24, 04:50 UTC — Rims of lips, looked at on 000 and 058: in the photo's light the mouths can no longer be told from the photo, and in
  studio light no patches are left. Four causes: the CC0 lips had painted dark corners and glints (`neutral.ts` now gives them one colour);
  lips that the photo does not show were filled with the skin's tone instead of the person's lip colour (`skin.ts`); eyes and mouth were cut
  out pixel by pixel, which left a comb (`openingsOf` in `seen.ts` tests against the outline); normals and light ended in a hard line where a
  surface disappears (`clearly`, `goOn`). Tests: `tests/scan/mouth.test.ts`, `tests/bake/neutral.test.ts`.
- Dec 24, 07:55 UTC — Eyes carry the photo's own light. `src/scan/eyeLook.ts` compares the drawn eye with the photo pixel by pixel and lays
  two small pictures around each ball: how much light falls there, and what the wet eye mirrors (sky, windows). Both eyes decide together
  whether irises are light or brown (`lightEyes`): 017 has grey-blue ones now, 174 lies in the shade like in the photo. Lashes are finer,
  stand in small tufts, and take length, density and colour from the photo; the wet edge of the lid is drawn in studio light only.
  `tools/lab/eyefit.ts` recomputes only the eyes of stored scans (20 s per person). Tests: `tests/scan/{unmix,eyeLook}.test.ts`.
- Dec 24, 08:12 UTC — No skin is folded over itself any more (`src/fit/unfold.ts`): where the photo pushed a lid or the wing of the nose
  further than the skin beside it, the shift is spread over the skin around. Ears move as a whole. That removed the white spot and the
  dark arc at 017's eyes. Before: 6 to 90 folded pieces per head, now none on all eight people tried. `tools/lab/allfold.ts` counts them.
- Dec 24, 08:20 UTC — Eyes of 174 (squint in the shade) and 207 (closed) checked in both lights: good. The teeth had a vertex attribute of
  single bytes that WebGPU does not accept; it is stored as floats now, and `tests/render/formats.test.ts` checks every mesh of the avatar.
- Dec 24, 08:35 UTC — WebGPU draws a whole scan (face of 174 in the photo's light) without a warning; `tools/lab/pictures/rungpu.cjs` has the
  flags for Chromium's software adapter. Teeth are set along the camera's line of sight (`tilt` in `src/fit/mouth.ts`): they stand a
  centimetre behind the lips, so a camera below the mouth (161) showed twice as much of them as the photo. Bright red cloth no longer
  turns salmon in studio light: the film curve washes out by perceived brightness instead of the largest channel (`Stage.ts`).
- Dec 24, 08:52 UTC — All twelve faces looked at in both lights: in the photo's light 174 058 000 207 125 145 183 can hardly be told from
  their photos. `src/photo/covers.ts` tells from the networks' classes and the landmarks whether glasses or a mask cover the face, and
  whether the lenses are too dark to see the eyes. Skin, shadows, brows, lips, eyes, gaze and expression leave out what is covered, and
  there is a message for dark glasses too. Checked on five people with glasses (401 to 405, CC0 photos from freestocks.org and
  negativespace.co), 014 with a mask and four bare faces: all right. Tests: `tests/photo/covers.test.ts`.
- Dec 24, 09:30 UTC — The person's own glasses in 3D. `src/fit/glasses.ts` unrolls the photo onto a slightly bent sheet in front of the
  eyes of the resting head and moves, turns and bends it until its left half looks like its right one; the half that the camera sees well
  tells what the other one is like. Lens edges are the smooth closed line along which the picture changes most. `src/bake/glasses.ts` turns
  outline, lenses and arms into a mesh with its own colours (tint and gradient of the lenses) and a picture of what the photo shows on it
  (reflections), which the photo's light uses. Traced on 401 to 405: outlines within about a millimetre of the photo on both sides, 3 s per
  person. Looked at on 402: in the photo's light hardly to be told from the photo. `tools/lab/glasslab.ts` traces stored people.
- Dec 24, 09:45 UTC — Glasses, second step. Arms run beside the head to the root of the ear, and bend down behind it (three places on the
  head carry them, `EARS` in `src/scan/build.ts`). Tests with glasses of a known shape on the average head, from the front and from the
  side: outline, lens, rim and hinges are found within a millimetre (`tests/fit/glasses.test.ts`); mesh, orientation, colours, other heads
  and storage are checked in `tests/bake/glasses.test.ts` (it found that the arms were turned inside out).
- Dec 24, 10:00 UTC — Frames look made, not cut out: the lens edge and the width of the rim are smooth closed curves (`waves` in
  `src/fit/glasses.ts`), the bridge is a band between two arcs (`bridgeOf`), and the piece at the hinge grows out of the rim softly. An arm
  ends where its shadow on the skin begins (`shadeBelow`): 405's was 14 mm tall and is 8.4 mm now. All five outlines lie on the photo.
- Dec 24, 13:05 UTC — Teeth stand where teeth stand. They were half a centimetre too far behind the lips, in a flat, narrow row, and up to
  1.5 times too tall, because moving a row for the photo also stretched it: hardly any light reached them, so a white smile came out
  grey-brown. Now the arch is a natural parabola (`arch` in `tools/lib/teeth.ts`), and each row is one solid piece of a natural size right
  behind the lips (`src/render/Teeth.ts`, `teethOf` in `src/body/mouth.ts`). They do not come through the skin in eleven strong expressions
  of five bodies and four scans (`tools/lab/teethpoke.ts`). Heels: shoes with heels raise the feet in every pose (`src/fit/shoeStance.ts`).
- Dec 24, 13:36 UTC — Eyes in studio light. The shade of the lids was twice as deep as measured on photos, so brown irises were worked out
  far too light (161 orange). `UPPER_SHADE`/`LOWER_SHADE` in `src/body/eyes.ts` follow the measured profile now, dark eyes know their usual
  brown (`src/scan/colours.ts`), and very dark skin gets no grey irises. Measured after a new eye fit of 14 people: 161 and 145 as in the
  photo, whites right everywhere. `tools/lab/eyeall.sh`, `irisp.ts` and `pictures/eyemeasure.py` repeat this.
- Dec 24, 13:45 UTC — Black fingers on left hands are gone. The skin's map has a corner that belongs to the inside of the mouth and is kept
  dark; the rectangle also held the tips of the left hand's fingers. `MOUTH_MAP` in `src/render/mouthLight.ts` now has a step that leaves
  them out, and a test looks at every vertex (`tests/render/mouth.test.ts`).
- Dec 24, 14:00 UTC — Both feet stand on one floor. Each foot was found by itself, so one could stand up to 7 cm above the other.
  `src/fit/ground.ts` tilts and rolls the floor a little and moves each foot along the camera's line of sight until both stand on it
  (`levelFloor`); a foot that is really raised (058) stays raised. The world of a scan stands on the lowest point of its shoes or bare
  feet (`shoesOn`, `placeInWorld` in `src/scan/frame.ts`). Before: 0.9 to 6.8 cm apart on 12 people, now 0 to 4 mm on the ones rebuilt so
  far (125, 145). `tools/lab/{floor,soles}.ts` measure it. Tests: `tests/fit/ground.test.ts`.
- The close view of the head fades out into the view of the whole person over 12 % of its side (`Shot.read` in `src/bake/shot.ts`,
  `skinTrust` in `src/fit/skin.ts`): its border was a straight line across arms, chest and coats. Pictures follow with the next rebuild.
- Dec 24, 14:03 UTC — Legs and feet outside the photo get plain jeans and sneakers from the wardrobe instead of staying bare
  (`firstOutfit` in `src/scan/outfit.ts`, test beside it).
- Dec 24, 14:13 UTC — The spike at the right elbow of 174 came from the left one: unseen skin is copied from the other side, and a joint that is
  bent far asks for skin that the bones have lost. Such places no longer tell anything about the straight joint (`firmness`, `BENT` in
  `src/fit/skin.ts`). Measured with `tools/lab/elbow.ts`: largest shift 39 to 20 mm, and the outline of the arm is smooth.
- Dec 24, 14:17 UTC — Things held in a hand are no longer painted on the fingers (`src/bake/held.ts`): every hand is compared with its own middle
  colour. Black without red, or green, is a thing, unless it lies on a nail. Shown on 161 (strap and grip) with `tools/lab/handdump.ts` and
  `handstat.py`; still to be seen in finished avatars.
- Dec 24, 14:30 UTC — A face that fills the whole photo is found as well: when nobody is seen, the search looks at the photo from further away
  (`listPeople`, `readPhoto` in `src/photo/vision.ts`). Seen in pictures: 161 rebuilt with the newest code has clean fingers (the grip of the
  skipping rope is gone), even shoes and arms on their outline.
- In work: the surface step (`fitSkin`) harms faces that look aside (404, 405, 402): crumpled far cheeks, a nose that is pressed flat. The fitted
  face before that step is smooth (`tools/lab/farface.ts` shows both). Being tried: smaller depth steps count as edges in the close view
  (`jumpMap`), and marks on hidden skin pull less. Hats have their own helper and page (`hats.md`).
- Dec 24, 14:50 UTC — The relief that the network reads on glasses and masks is no longer taken for skin (`reliefOver` in `src/photo/covers.ts`, whole
  lenses included, `hidden` in `src/fit/surface.ts`). The measured surface ran on from the cheek over a lens to the nose and pressed the nose of
  405 flat by 8 mm. Test in `tests/photo/covers.test.ts`. Still in work: far cheeks and nostrils of turned faces (404, 402).
- Dec 24, 17:52 UTC — People who look aside keep whole noses and cheeks (`src/fit/complete.ts`, test in `tests/fit/complete.test.ts`). The skin on the
  far side is a copy of the near one, but the copy also turned around how the whole head is held, which tore the face along its middle: holes
  beside the nostrils, a thin nose, a sunken cheek (402, 404, 405, 303). Now what both halves have in common (moved, turned about two axes) goes into the pose
  of the head (`leaning` in `src/scan/build.ts`), only the shape is mirrored, the copy begins gradually beside the outline, and the inside of the nose follows
  the skin outside. Frontal people (161, 125, 174, 207) stay as they were.
- Dec 24, 18:02 UTC — Smiles: the lips end where the teeth begin (`smile` in `src/fit/lips.ts`), measured by the red of the lip; the landmarks were up to a pixel (1.5 mm)
  inside the lower lip of 066 and inside the teeth of 401 and 501. An opening full of teeth is told apart from one with a dark gap, and two rows that touch from a
  single one by the dark line between them (`seamIn` in `src/photo/teeth.ts`): 066 has two rows, 404 one. Tests in `tests/photo/teeth.test.ts`.
- Dec 24, 18:12 UTC — The plain layer below a skirt or dress is dark like the inside of the skirt (`LINING` in `src/render/BaseLayer.ts`, also in the export).
  Skirts of a photo no longer count as covering the legs: `betweenLegs` in `src/wardrobe/scan.ts` looks for cloth between the thighs. Test: `tests/wardrobe/skirt.test.ts`.
- Dec 24, 18:28 UTC — Skin that a mask, a bracelet or a sleeve hides stands in the light of the skin around it (`src/bake/beyond.ts`): no pale patch with a
  sharp border any more (014). The hem of a mask shines on the skin beside it, so masks cover three millimetres more than glasses do (`HEMMED` in `src/photo/covers.ts`).
  Texels on the edge of two triangles were painted twice, which drew faint lines in the highlights. `tools/lab/skinonly.ts` paints the skin of a finished scan
  again in a minute, `tools/lab/skinview.ts` shows it in seconds without a browser. `docs/ARCHITECTURE.md` and `docs/PHOTO.md` describe the code as it is now.
- Dec 24, 18:40 UTC — A face has two halves (`src/bake/twins.ts`): brows, lashes and beards that the photo shows on one side only are mirrored, where both sides
  are seen their skin gets the same tone, and brows that glasses or a fringe hide on both sides are usual ones. 405 had half a beard and no brows seen from the
  front, 141 a beard on one cheek only. Lips below a moustache are not dark purple any more: bare lips are at most so much darker than the skin, and lipstick that
  is darker is also redder (`lipTone` in `src/bake/seen.ts`). An arm of which neither elbow nor hand is seen hangs down (`hangUnseen` in `src/fit/start.ts`), 405
  had a hand on the chest that is not in the photo. `tools/README.md` explains how the assets are made. The site builds (213 MB, no file above 24 MB).
- Dec 24, 18:50 UTC — Smiles. The edges of parted lips go exactly where the photo shows them (`partLips` in `src/fit/mouth.ts`); the opening of 404's smile was a third
  too low. The lips are closed at rest by the face units and no longer by the shape alone, so that the smile keeps its height. Teeth are compared with the light
  that falls on this head and not with the light towards the camera, and white teeth stay white in other light (`enamel` in `src/scan/colours.ts`).
- Dec 24, 19:08 UTC — Eyes. Lids keep make-up and their dark lashes in every light: what both eyes have in common beyond the shade of brow and nose is an own colour now
  (`makeUp` in `src/bake/even.ts`), and an eye that the photo hides gets the make-up of the other one. The cornea mirrors the main light of the studio, and eyes behind
  thick lashes stay a little darker (`src/render/eyes.ts`). Clear lenses no longer throw a shadow on the eyes (`isClear` in `src/wardrobe/glass.ts`), they looked like grey
  film. The usual skin behind the photo has no wrinkles of its own any more (`src/bake/neutral.ts`), young faces looked old from the side. Tests in `tests/bake/even.test.ts`,
  `tests/bake/{shot,layers}.test.ts` and `tests/render/reach.test.ts`. Being looked at in pictures: 404, 402, 058, 183, 174, 125 (`ey_` scans of the lab).
- Dec 25, 00:50 UTC — Make-up is told from hard sun shadows by the deepest shadows beside the same eye (`src/bake/lids.ts`): 058, 174 and 183 had red patches on their lids,
  125 keeps the eyeshadow. A dark hairline on one side is no tone of the skin for the other (`cover` in `src/bake/twins.ts`). The corners of an open mouth are dark red
  and not black (`GLOW` in `src/render/mouthLight.ts`), sunglasses mirror the lamps of the studio less (`TINTED` in `src/wardrobe/glass.ts`), they looked like grey film.
  **First person that nobody had tuned anything for (102):** face, clothes and pose are right, but the short beard was not found, because only its chin is dense and the
  lip nearly bare. `beardOnChin` in `src/hair/photoBeard.ts` looks at the darkest quarter of the chin without the light of the photo; measured on 14 people, beards are
  below 0.37 times the cheeks and colourless, bare chins above 0.45. Test in `tests/hair/beardOnChin.test.ts`. Left at 102: the belt is torn, a pink patch on one cheek.
- Dec 25, 01:05 UTC — How dark skin is follows from the clothes as well: no cloth reflects more than white cotton does (`clothedDepth` in `src/bake/light.ts`), so dark skin beside a pale
  top stays dark (062 came out L 49, now 42). The hue of skin comes from the middle tones of the photo (`hueOfSkin`), because its bright end takes the colour away; tanned skin in
  the sun became pale in the studio (102, 402, 404). Tests in `tests/bake/light.test.ts`. The network can be sure of arms that are nowhere (504 had a hand in front of the
  face, 402 one in the air): where the photo shows face, hair or wall the arm counts as unseen and hangs down (`withoutImagined` in `src/fit/start.ts`, tests there).
  **Seen in the new gallery and next:** 141's forearm runs through the shirt, people lean forwards when seen from the side (141), cropped hair looks bald in the studio (102).
- Dec 25, 01:31 UTC — People no longer lean when they are seen from the side. The reason was the lens: most photos do not name it, and a wrong one tilts the ground below the shoes.
  `src/fit/lens.ts` works it out: portraits are expected to come from a longer lens (nobody steps up to half a metre), and shoes that say the ground leans away below an upright
  person mean a longer lens still (`lensOf`; `throughRightLens` in `src/scan/build.ts` fits roughly, asks the shoes and goes on through the right lens). Large cameras that only
  write the real focal length are understood too (`src/photo/exif.ts`). Leans before → after: 141 13° → 6°, 017 7° → 3°, 405 23° → 5°.
  What is beyond the edge of a photo no longer counts as background (405 lay 54° forwards so that its legs were out of sight), and legs that the photo does not show stand
  straight below the hips (`standUnseen` in `src/fit/start.ts`). A forearm whose hand and elbow are seen lies in front of the body (`settleHand` in `src/fit/tuck.ts`), 141's was
  in the belly. Tests: `tests/fit/{lens,start,tuck}.test.ts`, `tests/photo/exif.test.ts`. Not yet looked at in pictures.
- Dec 25, 01:45 UTC — Tried a rough look at the shoes for the lens and dropped it: 141's lens came out as 1.93 instead of 2.43. Lips in deep shade get their red back (`BARE` in `seen.ts`): below a moustache they mirror more of the white sky than they scatter,
  which left 405 with grey-mauve lips in the studio (own colour before 47 13 9 in Lab, bare lips of others are 15 to 25 redder than grey).
- Dec 25, 02:02 UTC — No more spikes at the ankles of people whose legs the photo cuts off (405: the skin of the feet lay 46 cm away, and the
  avatar floated on it): what hangs below the edge of the photo is no longer pulled into the outline (`photoIn`, `pullInside` in
  `src/fit/evidence.ts`; used for skin, clothes and skirts). Test: `tests/fit/evidence.test.ts`. Seen in pictures: 141 stands upright and its
  forearm lies in front of the shirt. Next: outline of 405's glasses in the studio, coloured blotches of small faces in the light of the photo.
- Dec 25, 02:20 UTC — Glasses no longer bulge where the photo shows the shadow of their arm on the cheek (405: the lenses were 8 mm too wide):
  what only one half of the front shows is no part of it (`halfOf` in `src/fit/glasses.ts`, with the old way as a fallback), and the outline is
  rounded a little where rim, bridge and hinge pieces meet. Test: a made-up photo with such a shadow. 404's far half is still about 6 mm off,
  because its arm shows through the lens. Next: shine on dark skin and dark cloth in studio light, then 405's dots on the cheek.
- Dec 25, 02:26 UTC — Edges of shadows are no moles (`src/bake/even.ts`): 405 had three dark dots on the cheek where the shadow of the glasses ends. A mole has to be dark
  in the photo itself, not only after its light was taken out. Test in `tests/bake/even.test.ts`. `docs/PHOTO.md` describes the newer steps for clothes, shoes and wrists.
  Next: 102 — a warm hue of skin in the shade of a brick wall makes the light too blue, so white trousers come out cream and the navy shirt grey.
- Dec 25, 06:30 UTC — The light on skin is parted from the light on everything else (`PersonLight` in `src/bake/light.ts`, `against` in `src/bake/settle.ts`). Bright skin loses colour in a
  photo, so its hue comes from its middle tones; until now that also made the light of the whole photo bluer, and white trousers came out cream, a navy shirt grey (102, 402, 404). Clothes, hair, eyes and
  teeth now stand in the light in which white cloth is white, and only the skin keeps its warmer hue, with the difference in its own light maps. Moles have to have lighter skin all around them in
  the photo (`besideSpot` in `src/bake/even.ts`). Tests in `tests/bake/{light,settle,even}.test.ts`.
- Dec 25, 06:52 UTC — Seven photos that nobody had used before (601 to 607) go through the whole builder now; the built site made an avatar of one of them from start to finish (`tests/e2e/studio.mjs`, "Everything works").
  **Beards:** the shade below the chin gave two people a beard who have none. Only what lies above the edge of the chin tells now (`EDGE`), and beards that merely follow the jaw are told by both halves of the
  jaw being dark and colourless (`beardAlongJaw`, measured on 18 people; `src/hair/photoBeard.ts`, tests in `tests/hair/beardOnChin.test.ts`). **Shine:** a photo shows skin and cloth together with what they mirror, and the
  lamps of every other scene added that again: dark skin looked dusted with ash, black cloth grey. It is taken out of the colour there (`MIRRORED` in `src/render/SkinMaterial.ts` and `src/wardrobe/material.ts`), and matt cloth mirrors less.
- Dec 25, 06:59 UTC — Lips no longer stand out like a beak when the avatar is seen from the side (602: 15 mm in front of the lower lip, because lipstick and a mouth that is a little open lead the measured surface
  astray). `keepLips` in `src/fit/profile.ts` holds both lips within a millimetre of what the skin around the mouth says, only along the line of sight, so nothing changes in the photo's own view. Test: `tests/fit/profile.test.ts`.
- Dec 25, 07:13 UTC — The skin's own colour: its range of hue and chroma now depends on how light it is (`RANGE` in `src/bake/light.ts`), so fair skin beside a red wall no longer turns salmon in the studio (601).
  `redTint` takes the red shadows of a film look out of the redness that tells how light skin is (604: L 34 → 39, by eye about 50). Tests in `tests/bake/light.test.ts`.
  Tried on 34 people and dropped, because they did not tell more than the rule there is (rms 7 in L, half of the people within 3.5): grey world and other estimates of the light's tint, the whites of the eyes
  against the skin beside them, lifted blacks, how bright the scene is, redness of the middle tones only. Still wrong: 606 (L 66, by eye 46), 058 (51 / 36), 102 (69 / 57), 604. The slider "Tone" under Finish corrects it.
  Tools: `S/lab/minis.ts` keeps the few pixels the rules look at, `skinrule.ts` and `depthparts.ts` then try a rule on everybody in seconds.
- Dec 25, 07:20 UTC — Arms the pose network doubts (`src/fit/arms.ts`, tests in `tests/fit/arms.test.ts`). 601 lost her raised arm, a black sleeve on a dark column: elbow and wrist missed their limits by 0.01. Now the
  cut-out of the person decides (`armBeside`): something of the person beside the trunk where the network has a forearm. And a hand that is wholly in a pocket used to hang out of the coat, bare: when the outline of the
  body is that arm's sleeve (`armAtRim`) and nothing but cloth is where the network has the hand (`handInPocket`), the arm stays bent and `tuckHand` puts the hand below the cloth.
  Tools: `S/lab/armcache.ts` and `armrules.ts` list the decisions for everybody in seconds; `matteview.ts` draws what the app sees of a body.
- Dec 25, 07:26 UTC — Slightly parted lips (`shade` in `src/fit/lips.ts`, tests in `tests/photo/teeth.test.ts`): where it is only dark between the lips, a lip ends where it is half as dark as the gap, and never further
  out than its landmarks. 605's opening 6.1 % → 4.6 % of the face's height, everybody else as before. Tools: `S/lab/lipdraw.ts out.png keys…` (marks before and after on the enlarged mouth), `lipprof.ts` (brightness and redness
  across a mouth), `mouthzoom.py <gallery> <key>` (photo | photo light | studio).
- Dec 25, 07:46 UTC — Glasses lean as the photo shows it when the head is turned (`src/fit/glasses.ts`). A front that leans more towards the
  cheeks than usual pushes the lower half of both lenses to the same side of the photo, and laid on each other the round sunglasses of 601 became a V.
  The lean is now measured together with shift, roll and bend (0.20 instead of 0.11, lenses 57 × 47 mm), and an outline keeps a few sharper corners
  before it counts as smooth. A test wears glasses that lean twice as much as usual (true 0.24, found within 0.05).
- Dec 25, 08:00 UTC — Cut-outs are mended (`src/photo/mend.ts`, called in `readPhoto` after the classes; tests in `tests/photo/mend.test.ts`). The network for the
  outline loses black sleeves in front of dark walls and bare arms in front of a yellow tube. Where the pose network sees a limb that the cut-out lacks, and
  between loose pieces and the rest, the photo decides anew: colour and texture compared with the person and with the background around there, the bones, the
  class network, and neighbours of the same colour. What the class network surely takes for the background stays out (a passer-by behind 405, 503's shadow on
  the wall). Of 34 people it changes four, all for the better: 601 and 402 (gloved hand, elbow, coat front), 058 (a whole arm), 606 (patterned shirt). The part of the
  photo that is looked at also has room for hands that only the pose network sees (`withLimbs`). Tools: `mendtest.ts` (env FULL, DRAW, PIECES), `mendzoom.py`, `mendwhy.ts`.
- Dec 25, 08:00 UTC — How light somebody's skin is: tried on 34 people once more, with the blue that skin takes away, with single steps of brightness and with the face
  alone (`skinfeat.ts`, `facefeat.ts`, `skinloo.py`, `faceloo.py`: each person left out once). Nothing beats the rule there is (7 in L), and 606's brown skin still comes out too light in
  the studio. One photo cannot tell, so people will be asked: a row of skin tones beside the marks, with the photo's guess chosen. Next.
- Dec 25, 16:16 UTC — People can say how light their skin is: a row of eight tones on the questions page ("From the photo" is chosen at first), kept for the next photo
  like the height (`src/scan/tones.ts`, `ScanAnswers.skin`). `lightOn(view, mask, said)` gives the skin that lightness and the light the rest, so the avatar looks the
  same in the photo's light and right in every other; cloth never gets whiter than white. In Finish the slider "Tone" says what it is for. Tests: `tests/scan/tones.test.ts`, `tests/bake/light.test.ts`.
- Dec 25, 16:32 UTC — Two things that a warm film look did to 601. Her skin came out orange in the studio: hue and chroma of everybody's skin now lie a third of the way
  towards the middle of what skin can be (`TRUST` in `src/bake/light.ts`), and the rest counts as light, so nothing changes in the photo's light. Dark lenses were one flat
  brown: their tint may now go from nearly black at the top to brown at the bottom like in the photo, in steps that only ever get lighter downwards, because the
  sky on the upper half is no tint (`gradient` in `src/bake/glasses.ts`), and they hide 97 % instead of 93 %. Tests: `tests/bake/{light,glasses}.test.ts`.
- Dec 25, 16:40 UTC — Two more ways in which the pose network makes arms up, both on 606 (looked at with `armdraw.ts`; of 34 people only this one changes). A hand without any
  skin on the chest, at the end of an arm that is hardly seen, is made up (`withoutImagined`), and a forearm whose hand is not there hangs across the edge of the
  photo if its elbow is close to that (`hangUnseen`). And no hand folds back onto its own forearm: then the elbow is at the end of the sleeve that leaves the
  wrist beside the trunk (`elbowOfHand` in `src/fit/arms.ts`, `handturn.ts` lists the angles: 152° here, below 93° for everybody else). Tests: `tests/fit/arms.test.ts`.
- Dec 25, 16:42 UTC — Hands on thick clothes. The body fit rests a hand on the bare body, so 602's gloved hand on the hip was inside of the coat: 97 % of what the photo shows of it lay
  behind cloth. Once the clothes layer is there, and again when skirts and coats have their own shapes, `armOnClothes` (`src/fit/onCloth.ts`) brings such an arm to the front:
  shoulder, elbow and wrist turn so that everything that the photo shows of hand and bare forearm lies in front of the clothes and stays at its place in the picture.
  Skin, sleeves and gloves move along (`armsForward` in `src/scan/build.ts`). Now 8 % are hidden, where the hand presses into the cloth. `clothlift.ts` measures it. Tests: `tests/fit/onCloth.test.ts`.
- Dec 25, 17:00 UTC — Three small things. The light reflection in the eyes stood so high in the studio that lids which hang low hid it, and
  such eyes looked dead (058): the lower the lid, the lower it sits now (`SPARK` in `src/render/eyes.ts`). Corners of dark eyes that are
  nearly black in the photo gave the eye a blue hue: where the photo is that dark it says nothing about hue (`TOO_DARK` in
  `src/scan/eyeLook.ts`). A hand that the network does not find hangs with its thumb beside the forefinger instead of far away from it
  (`hanging` in `src/fit/hands.ts`). Tried and dropped: finding gloved hands in recoloured, turned or wider crops (0 of 18 found, and a
  passer-by's face taken for a hand), and posing them by their outline (only one hand of all test photos stands free of the clothes).
  Tests: `tests/scan/eyeLook.test.ts`, `tests/fit/head.test.ts`.
- Dec 25, 17:14 UTC — Eyes and mouth, looked at person by person. **Black of the photo** (`src/photo/black.ts`): film looks lay a faint brown or blue light over
  everything, and 604's nearly black irises came out as pale hazel. The darkest light of the whole photo is now taken off before eyes, lashes, lips and brows are
  measured, and below black brows a small brown iris is taken to be a dark one (`BROWN` in `src/scan/colours.ts`). **Make-up:** smoky eyes went grey in the studio, because painted lids could
  never be darker than a quarter of the skin. In soft light, which leaves no hard shadows beside the eyes, they may now be nearly black (`soft` in `src/bake/lids.ts`, `DARKEST` in
  `src/bake/even.ts`); hard light keeps the old limits, or deep-set eyes in the sun would look painted. **Teeth** that the photo does not show stay behind the lips; the jaw hangs a little for that instead
  of showing a bright lower row (`src/fit/mouth.ts`, 602). Tried and dropped: laying both halves of traced glasses on each other (no better), and 402's pointed lenses are right, they are cat-eye glasses.
  Tests: `tests/photo/black.test.ts`, `tests/bake/even.test.ts`, `tests/fit/mouth.test.ts`. Tools: `eyewhy.ts`, `eyesee.py`, `lidtable.ts`, `lidwhy.ts`, `blackpoint.py`.
- Dec 25, 17:35 UTC — Hazel eyes that mirror a white wall came out grey-blue (607, irises 17 pixels wide in radius). Large irises are now read where neither lashes hang over
  them nor anything shines on them (`calm`), what is brighter than an iris can be counts as mirrored, and the hue is the nearest place on the line on which all irises
  lie, from dark brown over hazel and green to blue (`irisHue` in `src/scan/unmix.ts`, used from 6.5 pixels on, alone from 11 on, in `src/scan/colours.ts`). Checked on everybody with
  large eyes (`hues.ts`): 606, 062, 102 brown as before, 401, 502, 602, 603 stay blue or grey. Test: `tests/scan/unmix.test.ts`. 602's smoky eyes are dark in the studio now (seen).
- Dec 26, 02:30 UTC — The shade below a moustache made the lips of 405 nearly black in the studio (1.6 darker than the skin as a log; bare lips are at most 0.9 darker). Lipstick may
  still be darker, but only if its red stands out from its green, because shade looks mauve and not red (`lipTone` in `src/bake/seen.ts`). Test: `tests/bake/lips.test.ts`. Tool: `lipown.ts` prints everybody's lips.
- Dec 26, 02:58 UTC — **Stubble** (161) fell apart into blotches in the studio: soft darkness counts as shade and went into the light of the photo. Neither darkness nor hue tells stubble
  from shade, but its texture does: it is rougher than the cheeks at the lip, the chin and the jaw of both halves, which no bare face is (12 people measured). `src/bake/stubble.ts` finds it
  before the shadows are read, and the skin below it is then treated like the skin below a beard. The older check in `even.ts` is gone. **Dark lipstick** under a film look came out brown (604,
  125): its faint light now also comes off the lips of the skin map (`black` in `src/bake/seen.ts`). **Irises** had a grey veil of mirrored light over them, which made dark brown eyes pale in
  the studio (`CLEAR` in `src/render/eyes.ts`). Tests: `tests/bake/stubble.test.ts`. Tools: `stub3.ts`, `whites.ts`, `skinraw.ts`. Four new test people (701 to 704, CC0 photos): men with
  short beards or stubble, one of them sitting. 606's skin comes out about ten steps of lightness too light; a photo alone cannot settle that, so the app asks.
  **Next here:** look at 161 and 604 repainted; then bands between face and hair (161 125 066) and 141's forearm.
- Dec 26, 03:10 UTC — **Brows** of people whose skin around the brow is a little darker (single hairs, make-up) lost that share of their darkness in the skin map, because they were compared
  with the skin beside them (`SHADE` in `src/bake/even.ts`: 0.5 allowed, now 0.15 for brows). Measured with `ownbrow.ts` and `browval.py` (new): 161's brows are 1.75 darker than the forehead
  in the photo (as a log), in the studio they were 1.3. The rest is mostly the lamps' shine on them. **Irises** are clearer again (`CLEAR` 0.12, `DULL` 0.03 in `src/render/eyes.ts`).
- Dec 26, 03:28 UTC — **Smiles** in the studio: teeth were darker than the skin and greenish (404), although the photo shows them brighter. The share of light that gets between the lips was taken
  off twice, by `mouthLight.ts` and by the shadow map (teeth and tongue receive no shadow any more, `HeadParts.ts`), and white teeth kept too little of their brightness and hue (`KEPT` in
  `src/scan/colours.ts`). The walls of the mouth beside the teeth glowed orange: they turn away from the lamps and are dark now (`WALLS` in `SkinMaterial.ts`). Seen on 404 in both lights.
  Skin maps of 12 people looked at side by side (`skinmap.ts`, `skinmap.py`): even and plausible, nothing left there that gives the avatar away.
- Dec 26, 03:43 UTC — **Shadows below the brow are no eye shadow** (174, high sun): the lids came out dark red in the studio, because the skin beside *that* eye happened to be sunlit, so nothing explained how dark
  the lid was. One sun shines on both eyes: in hard light the deepest shadow beside either eye counts for both (`lidsOf` in `src/bake/lids.ts`). **Studio**: a weaker rim lamp (1.05 instead of 1.5) and less oily
  skin (`shine` 0.2 instead of 0.3) take the white patches off foreheads and short hair (174, 701). Skin in the studio measured for 16 people (`skinshift.py`): hue 48 to 59 degrees, chroma 18 to 27, as real skin.
- Dec 26, 04:05 UTC — **Brown eyes behind glasses stay brown** (703: grey-green in the studio, since the lenses mirrored a pink and blue sheen on them). `brownBelow` in `src/scan/colours.ts`: below black brows an iris
  that looks only half cool is brown, and one that is clearly blue or green is that (602, 603: blue eyes below painted brows stay blue). Tests in `tests/scan/unmix.test.ts`; lab: `hues.ts`, `tonesof.ts`.
- Dec 26, 12:22 UTC — **Arms can be straight, and what a portrait does not show hangs and stands plainly.** The base body stands with its elbows bent by 43 degrees, and the fit never let an arm be straighter than that: hanging arms
  came out with the forearms pointing forwards (`HINGES` in `src/fit/human.ts` now goes down to a straight arm). Portraits (704, 506, 405, 502, 504): an elbow below the edge of the photo counts as unseen however sure the
  network is; arms that nobody sees get the lengths of whole arms, keep the angles they hang with (`UNSEEN` in `src/fit/body.ts`) and their made-up marks have no weight. `src/photo/portrait.ts`: a shoulder beside the face instead of
  below the chin is no shoulder (34 of 36 test people have them 0.1 to 1.2 faces below it); then a plain body stands upright below the face, turned half as far as the head. A trunk whose hips are not in the photo leans 20 degrees at most.
- Dec 26, 12:45 UTC — **303's eyes are brown, not blue.** In the shade of her hair the wet rim of the lid was taken for the white of the eye. It is as red as skin, and beside it a black iris looks blue. `whiteOf` in
  `src/scan/unmix.ts`: a "white" with the hue of skin that is darker than a white would be in that light is not used, a usual white takes its place. A white that is as red but bright stays: 302's photo
  has a pink filter and her grey-blue eyes are right. Measured on 27 people: only 303 changes (066's left eye by a tenth, it stays green-grey).
- Dec 26, 13:08 UTC — **A hand on the head is at the head** (207, 302, 602, 603, 605: the hand in the hair or behind the ear floated up to 35 cm before the face, and hid the cheek from the photo's camera). `touchesOf` in `src/fit/start.ts` tells
  which finger touches the head and how deep the head is there (cheek, chin or ear); the fit then ties that knuckle to the *fitted* face in depth (`touching` in `src/fit/body.ts`), because the network's head is up to 24 cm off
  against its own shoulders. The elbow starts in front, with usual arm lengths, and such a hand is never tucked behind the body as a hidden one (602's glove was). A hand that waves beside the head stays where it is.
  **Portraits**: made-up hips lean 6 degrees at most (was 20), made-up legs go on in the line of a trunk that leans back and are held there, feet that nobody sees stand side by side (603's legs swung into a wide cross), and
  without hips in the photo the frame of the body stays near the middle instead of ending feminine or masculine by chance (704). Tests: `tests/fit/handAtHead.test.ts`, `tests/fit/start.test.ts`. Being looked at: 504, 506, 602, 703, 704.
- Dec 26, 13:16 UTC — **Arms and legs that a photo does not show hang plumb, however the trunk turns.** They were held at the angle to the trunk that they had at the start, and when the fit then turned the trunk they swung
  with it (704 stretched both arms forward). Now they are turned back before each round (`Human.turned` in `src/fit/human.ts`, `plain` in `src/fit/body.ts`). 602's gloved hand, which no network finds as a hand, had been turned away from
  the face to below the chin: a hand on the head keeps the direction that the body fit gave it (`raised` in `src/fit/hands.ts`). Looked at 11 people: 502 (used to lean 73 degrees), 504, 506, 704 stand plainly, 602 holds the hand at the ear,
  405, 404, 145, 703 as in the photo. Tests: `tests/fit/unseenArm.test.ts`, `tests/fit/head.test.ts`. Next: rimless glasses (703).
- Dec 26, 13:22 UTC — **Rimless glasses** (703: the network hardly sees them, so the avatar had none, and the edges of the lenses were painted on the skin as pale lines). `halfSeen` in `src/photo/covers.ts`: a faint fine line that
  crosses the nose and goes on beside both eyes means glasses; what the network half sees then counts three times. Of 36 test people exactly those seven who wear glasses are found. `fineOf` in `src/fit/glasses.ts`: the edge of such a
  lens is a closed fine line in the unrolled photo, lighter or darker than both its sides; the smoothest path along it is the lens, a bar over the nose and pieces at the hinges hold it. Fine wire takes the same way. Tests:
  `tests/photo/covers.test.ts`, `tests/fit/glasses.test.ts`. Lab: `faint.ts`, `finds.ts`. Now: twelve people are rebuilt (`r1`), three helpers do the last round (motion, app, looks).
- Dec 27, 09:52 UTC — **No coloured line at the old hairline** With another hair style, or with "No hair", an avatar from a photo kept a green and pink line where the hair of the photo began. What the bake noted there about light belongs to
  that hair, so `SkinMaterial` leaves it out where the skin is drawn anew, begins with that a little further out, and shades the scalp after the hairline of the chosen style, not that of the photo. All of it only acts with another
  style. Found and worked out during the walk through the app (602 with "No hair").
- Dec 27, 10:06 UTC — **No edges and squares in the skin beside a hand** In the studio 602 had a brown square beside the mouth, steps down the cheek and a bright line along the neck. The colours were clean, the relief (normal map) was not: it ended at once
  where the hand hides the skin, and other light shows such an edge. It now rises over half a centimetre from every place that the photo does not show (`calmed` in `src/bake/seen.ts`). The light is taken out of the colour with the same relief,
  so in the light of the photo nothing changes.
- Dec 27, 10:32 UTC — **Throats and hands without shiny ridges, teeth in the shade of the lip** In studio light 602 had bright lines like wet plastic along throat and jaw. The network reads the shape of a neck 20 and more degrees away from
  the mesh, and that whole difference went into the relief. On the head, which is fitted to hundreds of marks, the relief still follows the photo. Everywhere else it keeps tendons and knuckles, but a difference of 20 degrees becomes
  11 (`turned` in `src/bake/seen.ts`, with a test). Folds of cloth no longer get into the relief of the skin either. And teeth that show through a narrow slit were nearly as bright as the skin in the studio: lamps stand high, so they now lie in the
  shade of the lip, wide smiles hardly change (`src/render/HeadParts.ts`). In the light of the photo everything looks as before. Lab: `turns.ts` measures how far the relief turns head, neck and body.
- Dec 27, 10:36 UTC — **Dark slits stay dark in the studio, white smiles stay white** The shade that teeth got a few minutes ago was the same for everybody, and 404's bright smile turned grey. It now follows what the photo shows between the lips
  (`slitOf` in `src/render/mouthLight.ts`): a mouth that the photo leaves almost black (602, 207) swallows most of the light of a narrow opening in the studio as well, teeth that are as bright as expected or brighter get all of it. The wider the mouth
  opens, the less it matters, so a smile that is chosen later shows white teeth on everybody.
- Dec 27, 10:40 UTC — **No dotted line along the jaw above a high collar** (066): where the jaw of the avatar reaches a pixel or two over the collar in the photo, the knit's dark dots were painted on the skin. Inside the face the bake used to
  believe only in strands of hair, because the networks also call beards and shadows cloth. Close to the outline of the face (the last eighth of the way from its middle) cloth now counts as cloth too (`outlineOf` in `src/bake/seen.ts`), and the skin
  beside it goes on there. Also looked at with today's skin: 404 has a clean jaw and a white smile, the likeness of 066 and 602 is very good in both lights.
- Dec 27, 15:18 UTC — **Sunglasses without humps** (601, 401). The edge between a dark lens and its dark rim can hardly be seen, and light that is mirrored in the rim pulled it up and down by some millimetres. The outline of the frame is clear, so the edge
  keeps an even distance from it now (`insideOf` in `src/fit/glasses.ts`), and a lens bulges outwards everywhere (`bulging`). Tests: `tests/fit/glasses.test.ts`. Lab: `glasslab.ts` draws the traced frame on the unrolled photo.
- Dec 27, 15:25 UTC — **A slim person under a coat is slim when the coat comes off.** The fit of the body expects about a centimetre of cloth, so coats and jackets became body: 602 got a waist of 89 cm and a weight of 0.88, 401 the same,
  703 (a bearded man in a flaring jacket) got wide hips and a bust. In the clothes of the photo that is right and stays exactly as it was. As soon as such a coat is not worn, the studio now shows the *figure*: `figureOf` in `src/fit/figure.ts`
  estimates the build a second time, slice by slice of trunk, arms and legs. Bare skin and close clothes tell the shape, loose ones only how large it can be at most, an average build fills in the rest. Head, hands, feet, height and all
  joints stay. 602 goes from 105/89/110 cm (chest, waist, hips) to 90/74/95, 401 from 101/90/106 to 90/75/94, 703 from 88/71/109 to 90/74/92; 802, 803 (close clothes) have no figure and do not change. A beard says more about the frame
  than a jacket that flares, unless the person named the build (`Scan.framed`). Nothing is stored for it, so saved avatars have it too. Coat on again (or undo): the body of the photo is back, number for number. The sliders of the
  body keep their whole way, and the measurements are those of the figure also while the coat is on. **The tape** measured the forearms as well when a wrist hung beside the waist (801: "waist 122 cm", now 70; `src/body/measure.ts`).
  Tests: `tests/fit/figure.test.ts`, `tests/studio/session.test.ts`, `tests/body/measure.test.ts`. Lab: `figure.ts`, `wd.cjs` (dresses a scan and takes pictures). Left: under a coat the figure is a careful guess near the average.
- Dec 27, 15:36 UTC — **Hands that rest behind the hips, and people who do not tip over** (804: both hands on the back of the hips; the left one lay in front of them). `isBehind` in `src/fit/tuck.ts` asks for four things at once: no hand found,
  the wrist further away than the hips, hardly visible, and clothes where the fingers should be. Then the hand is laid against the back of the body, the elbow does not go in front of the shoulder, and nothing of the arm may lie before the trunk (test).
  Where the photo ends above the feet only the balance keeps a body upright, and it was soft: 804's feet came to stand 30 cm behind her. It is firmer there now (`BALANCE` in `src/fit/body.ts`): legs and trunk are in line again.
  Lab: `stance.ts` lists how everybody stands (trunk, thighs, shins, feet), `behindtest.ts` tries the hands on a finished fit.
