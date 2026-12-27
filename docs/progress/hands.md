# Hands and arms

## Last round (Dec 24, from 19:20 UTC)

- **Fingers hold together** (`readHand`): at rest the fingers of the rig stand apart like a fan (13 to 20 degrees), so side by side needs a
  spread of its own (`sideBySide`), which is now what fingers do unless the marks speak against it. Neighbours bend alike. Marks beside the
  skin count half. When a hand is closed but for a finger or two, those lie along the thing that is held, and close as well (`CLOSED`), and the
  arm does not follow their marks any more (`sure`). Checked as bare hands on all twelve: 145 and 125 without a fan, 161 has fists.
- `lab/handtest.ts` settles hands again from kept fits in seconds, but arms drift when they are settled twice (058): judge with `fitonly.ts`.

**Works:** hands that the photo hides in a pocket or under the other arm are found and put there (`src/fit/tuck.ts`): `isTucked` asks the
classes of the photo at the places of the fingers, `tuckHand` bends the arm until every part of the hand lies in front of the body where
the photo shows skin and below its surface where it shows cloth. Crossed arms rest on each other (`CROSSED` in `src/fit/body.ts`).

Hands that are seen lie where the photo shows them: `settleHand` moves the whole arm until all 21 marks fit (before, only the wrist of the
body fit counted, which was 2 to 10 cm off), with fingers drawn beside the hand moved onto its skin (`onSkin`). Looked at on all twelve from
close by, as bare meshes.

**In the middle of:** looking at 017, 000 and 145 in finished avatars, then fingers of all twelve.

**Left:** the same in finished avatars, the step in the upper arm of 174.

**Good to know**

- A photo hardly tells whether an elbow is in front of the shoulder or behind it. `armsThrough` tries both; the pocket decides.
- `fitBody` sets the fingers of hidden hands itself, `fitHands` leaves fingers alone that are not at rest.
- The hand network makes up fingers that it cannot see, and puts them where the cloth is.
- Dec 24, 14:05 UTC, by the lead: `settleHand` moved bare arms up to 3 cm off the outline that the body fit had matched to within 5 mm (174,
  183), and the skin was then pulled back into fins. Now the elbow and the line of a bare forearm hold their place (`held`, `aside`), an arm
  in a sleeve stays within the outline of the person (`sleeve`), the hand may tilt more instead, and both ways of pointing in depth are
  tried (`OTHER_WAY`). The middle of the arms follows twist bones, which counted as trunk before (`boneAt`). Measured: 174 26 to 5 mm at the
  left forearm, the marks of the hands as close as before. `tools/lab/{bodyonly,settleonly,armfit,handshow}.ts` repeat it.
- Dec 26, 12:45 UTC, by the lead: **302 wears her dark red gloves.** `findGloves` lost both: the one on the hip ran on into a jumper of the same hue, and the marks of the hand behind the ear lay on
  a strand of hair. Now (1) when nothing else shows where a glove ends, lightness counts in full (`ALL_OF_IT`), (2) threads of shade are cut before the glove is asked for its end, (3) what lies on hair is no
  glove, (4) once one glove is known, its colour is looked for around the marks of the other hand (`beside`). Checked on all 36 test people: 402, 403, 601, 602 as before (602 without its hole), nobody else gets any.

## Photo people in motion (Dec 27)

Quickest look: `lab/motionsheet.ts` draws a finished scan in poses in Node in about 10 seconds per person, dressed as the app dresses it (`fitOutfit` and `ClothSim`).
`build/motion/bg.sh 602 066` whole people, `build/motion/legs.sh name 602 066` what hangs across the legs from close by, sheets in `build/motion/sheets`.
The viewer page `src/dev/scan.ts` does NOT move cloth (no `ClothSim`), the app does.

**Works now**
- Skirts, dresses, coats and long tops of a photo move. Before, `ClothSim` knew only the ids of the wardrobe, and thighs came through every skirt of a photo.
  A garment counts as hanging when it is bound to the surface that spans the legs (`hangsFree`).
- A held pose is reached in twelve steps from the resting body (`between`), so that cloth ends up on top of a raised thigh and not below it.
- The way of each particle is averaged with its neighbours (`even`, `lift`) and carried by twelve instead of four particles, or the fine mesh of a photo shows creases.
- Trousers and tights below hanging cloth stay whole and go on bending with the leg (`withoutHanging` in `layers.ts`). Before, holes with bare skin opened when the coat rose.
- Skin deep inside a loose garment is hidden by looking around every point (`withoutPits` in `layers.ts`). Before, the armpit came through a wide coat when the arm rose.
- `Performer.wear(garments)` measures the body with its clothes (`dressed` in `figure.ts`): hands on hips rest on the coat, crossed arms lie on the sleeves, hanging arms keep out of it.
  Cloth that hangs outside the thighs gives way and does not count. A pose held as given, such as that of the photo, keeps its angles.
  `src/studio/session.ts` has to call it after `this.view.setGarments(garments)`: `this.performer.wear(garments)`. Until then the app poses the bare body.
- Cloth that an outer garment presses down keeps 6 mm of room where it comes into sight (`IN_SIGHT` in `press`). Before, a shin came through the tights above a boot.

Clips frame by frame with moving cloth, and its time per frame: `build/motion/clips.sh name 602 066`. Seen well: walk, dance step, wave, talk, jumping jacks.

**Left as it is**
- In the walk clip of the library the knee snaps straight within three frames before the heel lands (the clip itself has it, the solver softens it). A hem swings hard there.
- Moving cloth is only in the app. Exported files carry plain skinning, so raised thighs come through skirts there.
- Dec 27, 10:48 UTC — **Hands rest on the coat in the app too** `session.ts` tells the performer what the avatar wears every time an outfit is put on (`performer.wear`), as the picture sheets already did. Until now the app posed the bare body, and
  hands on hips sank into thick coats. With a test in `tests/studio/session.test.ts`.
