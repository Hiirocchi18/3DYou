# Shoes and feet, watches and bracelets

- Dec 26, 03:34 UTC — **White shoes in the sun** (174, 058) turned slate grey in the studio: the sun makes white leather brighter than a photo can show, so photo divided by light is grey, and
  blue where the light is warm. `whiteOf` in `src/bake/shoeLight.ts`: what the photo itself shows as white (`Panel.seen`) is white, and the light map gets less by as much, so in the photo's light
  nothing changes. Cream stays cream. `underLight` in `src/bake/whites.ts` no longer darkens white leather either. Tests in `tests/bake/shoes.test.ts`.

- Dec 26, 03:43 UTC — **Tan leather is no skin** (701): the network that names things took brown lace-up shoes for bare feet, so they became sandals with toes. `src/photo/leather.ts` looks at the feet once, right
  after the photo was read: what is far more orange than the ankle above it is leather (hue apart by 0.52; bare feet and sandals: at most 0.2). In a closed shoe its white shine is leather, too. The skin of the feet no
  longer gets the colour of the shoes either. Fires for none of the other 38 stored photos. Tests in `tests/photo/leather.test.ts`, lab: `leathers.ts`.

## Wrists (new on Dec 25, 01:20 UTC)

Watches and bracelets are garments of their own: `photo:wrist-l` and `photo:wrist-r`, slot `accessory`, made by `bakeWrists` (`src/bake/wrist.ts`)
and called in `paint` of `src/scan/build.ts`.

- `wristTube.ts` lays the skin of the forearm out flat (384 columns around, half a millimetre per row, row 0 near the elbow).
- `wristShown.ts` reads the photo on that sheet: colour without the light, skin or thing. Clothes do not hide the arm there, because arms often sink into them.
  `other` is the part of the things that the network takes for no cloth: it tells beads right below a sleeve (145) from a cuff.
- `wristFind.ts`: a band that crosses all of the arm that is seen, looks unlike the skin around it, and has bare skin on both sides.
  It tries many slants, takes the clearest band, and looks again at what is left. A sleeve or a glove has skin on one side only.
- `wristRing.ts`: the ring all around; one long piece that is much taller than the rest is the case of a watch.
- `wristPaint.ts`: own colour and light of the photo; on the hidden side the strap is repeated back and forth.
- Lab: `build/wrists` in the scratch folder: `prep.ts` keeps the fitted body, `find.ts` draws the sheets with the edges found (`f_<key>.png`), `put.ts`
  puts the rings into a finished scan (`lab/wr_<key>.pack`).

- `build.ts` hands `bakeWrists` the view as it was before `readWorn` corrected it (`uncorrected`): `carriedThings` and the sleeves had taken
  the bracelets for a bag or a part of the arm, and a whole build lost most of them.
- Rings go through the wardrobe on the `glass` path of the glasses (an empty lens), because `pushOut` lifts cloth 5-10 mm off the arm.
- Next to a bracelet that was found others are looked for less strictly (`BESIDE`). `keepRound` keeps rings from going around the thumb.

Found: 102 watch, 058 white watch, 141 both wrists (three on the left), 017 both wrists, 145 beads on the right. Rightly bare: 125, 174, 207,
066, 183, 000, 014, 161, 062. Open: the case of 017's black watch shows only at the outline of the arm, so it is a plain black band;
the bracelets on 058's other wrist are not found.

## Laces and the colour in photo light (Dec 25, 01:55 UTC)

- Black leather (`darkness` in `shoeSheet.ts`): the shine of a room is as bright as the leather, so lines get more contrast (`clearLines`),
  more relief, and their gaps are closed to the light of the room (`extra.b` in `relief`). `aboveNoise` holds the grain back.
- `settleLight` in `shoeLight.ts`: after both shoes shared their colours, the light map is set so that own colour x light is the photo again.
  `Panel.shown` is the colour against the unclipped smooth light: the clipped one had made soles and stripes of 141 pink.
- The grey band on the lower half of soles (125, 017, 066) is no colour: while the photo is compared the avatar stands at height 0 and its
  soles reach through the see-through floor. `root.position.y = lift` cures it, as the camera of the photo goes up with the avatar
  (tried in a copy of `src/dev/scan.ts`). To be changed there and in `src/studio/session.ts`, which are not files of this part.
- Open: 141's shoes are fitted too short and too tall at the toe (`feet.ts`, miss 0.13); its laces are as the photo shows them, 45 pixels wide.

## Last round (Dec 24, from 13:20 UTC)

- **Toe and heel** (`fit/shoe.ts`): the upper rises from the sole as steeply as the side view, so no more turned-up lip; the sole stands
  out less. Low heels (`step`): `findStep` in `shoeSeam.ts` looks for the ground between heel and ball a centimetre above the floor.
- Cuffs reach further up into the trousers, which closed the bare gap at 141.
- Open: white laces of 141 are a fan without a bow; 145's sole is a dark slab without welt and heel; ends of trousers and boot shafts
  still show a step (066). 125 (straps) was only checked in the numbers, 000 and 017 only in quick pictures.
- Thorns in the leather (017) came from folds in the pressed skin; `withoutThorns` in `shoeWrap.ts` ignores what few places ask for.
- Socks go on by whole pieces of their pattern (`goOn`), not mirrored. Networks take half of a sock for trousers: `giveBack` returns what has
  another colour than they do, so 145 has its bricks and 017 its stripes. Brown leather no longer votes against itself in `readCollar`.
  Highlights on brown leather belong to the light (`shineOf`).

- **Open or closed** (`showsToes` in `shoeCollar.ts`): a shoe is open only when the network itself sees skin on at least 15 % of both
  shoes below the ankle, and the colour agrees. Before, the colour alone decided above 55 mm, and the brown shoes of 145 became sandals.
- Shoes skip the test for ripped cloth (`wardrobe/scan.ts`), which had made saw teeth of the straps of 125, and have no drawn leather
  grain any more (reptile skin at 145, white dots at 125, 066 and 141).
- **Lines belong to the shoe** (`shoeLight.ts`): only what is wider than two centimetres, plus steps that survive a median (cast
  shadows), goes into the light. Laces, seams and stripes stay in the own colour. White shoes are at most 0.62, so their lines are not
  clipped. The grain of hidden leather is made of random pieces, because mirrored ones look like an ornament.
- **141**: flat angles count for more now (`plain` in `shootPanels`), which closed the gap in the side stripe; the clearer of two views
  wins instead of both being blurred together (`better`). The turned-up trouser leg that the networks take for the shoe is painted
  as cloth on the top of the upper (`shoeCuff.ts`), so the shoe looks low.

**Works:** feet are moved to their place in the photo (`src/fit/feet.ts`), shoes are built on a last with sole, heel, toe box and
collar (`src/bake/shoe*.ts`, `src/fit/shoe.ts`), both shoes share what one of them shows.

**New (Dec 24):** the foot fit starts from the best flat stand as well as from the best turn, so feet that point far outwards
(141) and feet that cross (145) are found. High heels are taken when they explain the outline clearly better and the ground
below the arch is seen (125, 000). Feet may be up to a fifth shorter than the body fit thinks.

Shoes are closed meshes now: all sheets meet point for point, only sandals have edges. The foot and the tights around it
(clothes are fitted to that surface) are made as long as the shoe is and lie 5.6 mm below the leather. That removed the grey
bars, the pieces behind the heel and the white holes at the toes.

Sandals (125): the upper lies on the skin (`shoeWrap.ts`), its straps are the few straight bands that explain the photo best
(`shoeStraps.ts`), and there is an insole. The slow part of the colours is the light of the photo (`shoeLight.ts`) and goes into
`maps.light`; hidden sides get the grain of a calm piece of the seen leather.

The line where the sole ends is read from the photo (`shoeSeam.ts`), turned-up trousers are told from the shoe by their hue, and
the shaft of a boot that tights go into belongs to the shoe (000, 207; on black tights it ends where the picture gets calm).
The upper bends at the ankle with the weights of the skin and at the ball with those of the sole (`moveAlong` in
`shoeWrap.ts`); taking both from the skin let toes through when the ball bends far.

A closed shoe is widened wherever foot, tights or lining need room (`makeRoom` in `shoeWrap.ts`), so nothing comes through the
leather any more: the dark specks in the shafts of 000 and 207 and the dark ring of 066 are gone. A turned-up trouser leg that
was taken for the shoe (141) closes the collar at its usual height.

Tights end inside the boot (000), and the shaft of the clothes layer comes in to the boot at the ankle (066, `shoeShaft.ts`).

Feet that the photo does not show get no shoes: `fitFeet` wants 45 square centimetres of foot in the picture (the pose network
claims to see ankles that lie outside of it), and `bakeClothes` leaves out shoes that nobody saw, except the shafts of boots.

Small heel drops (up to about 2 cm) are all in the sole now (`dropOf` in `fit/shoe.ts`): the foot stays level in the shoe, so the
sole rests on the ground in every pose. Only real heels raise the foot. The fit holds on to the length of the foot and to flat
soles much more firmly: 141 had become a short wedge in whole scans.

Where the networks take a toe or a sole for the ground, everything that lies under the fitted shoe and is nothing else counts as
shoe (`shoeShare.ts`): without it 141 lost its stripe, laces and white sole. Sandals are left out, because there is skin between the straps.

The straps of 125 are read from the shoe that tells more, not from the mean of both; the edge of the insole under the arch is no
strap, something always holds the toes, and the leather of the heel closes where the photo does not look (`shoeStraps.ts`). The cover
falls off over 12 mm across an edge of a strap: the mesh is cut along it, and a hard step gave edges like a saw.

Socks above low shoes are a garment of the fitted shoes now (`shoeSock.ts`): the photo is laid on a tube around the ankle where the
fitted foot is, levelled by height, and the pattern goes on around the leg and up below the trousers. Before, 145 had smeared
socks with skin between them and the trousers, and 017 lost its stripes. `shoeSheet.ts` holds what shoes and socks share.

Threads of a sock no longer colour the collar (145), and the skin under the heel does not pull a thorn out of the leather (017).

A shaft lies in the layer above its boot, and the boot goes in to the leg below it (`goUnder`): both had fought for the same place
and left a black fringe (066, 207).

`fit/shoeStance.ts` lets heels stand in every pose: clips are made for flat feet, so 000 and 125 tip backwards on their heels in all
poses but that of the photo. **It is tested but not wired in yet**, because that belongs in `studio/session.ts` and `dev/scan.ts`:
after `setGarments` `this.stance = stanceOf(meshes of slot 'shoes', view.rig)` and `this.lift = this.stance.depth`; every frame, before
`view.apply(acting)`, `standIn(this.stance, view.rig, acting.pose, acting.planted)`. The photo's own pose is left as it is.

**In the middle of:** whole scans of all twelve with this code (scratch: `full.sh`, about 25 minutes), then `feet.sh` for the
pictures from all sides in photo light and studio.

**What the next person must know**

- `wardrobe/scan.ts` pushes every vertex of a photo garment at least 2 mm away from `model.tights`, and folds a hem along every
  open edge. A lining that lies closer than that to the foot comes through the leather, so whatever moves the foot
  (`fit/shoeFoot.ts`) has to move the tights as well, and a sheet with an open edge gets a hem that shows.
- Without `maps.light` the leather weave of `wardrobe/material.ts` is drawn at full strength, as light dots on dark shoes.

**Still gives the avatar away (Dec 24):**

1. (done) 066: flecks of skin along the edge of the sole: skin is pressed inside the wall of the sole as well.
2. (done) Feet that are cut off get no shoes, and bare feet stay bare: both seen in the renderer with a changed photo of 183.
3. 141: (length done) white sole slightly pink in photo light.
4. 145: toe less pointed than in the photo; the socks (clothes layer) are smeared.
5. Whole scans of all twelve in the renderer, in photo light and studio, from 45, 90 and 180 degrees.

Known: under closed shoes the skin is pressed as far in as the leather (`shoeFoot.ts`), so a foot without its shoes has a deep
hollow under the instep and a flat big toe (066 most, 183 less). It could keep its plain shape where the shoe hides it surely, but
the wrapping of the upper (`makeRoom`), the anchors and the socks read the same skin and would have to use the tights instead.

- Dec 25, 00:50 UTC, saved by the lead for the shoe helper (the usage limit came first): laces and seams of white shoes get back the contrast that the bright end of a photo
  takes away (`clearLines`, `paleness` in `src/bake/shoeSheet.ts`: 174 and 183 had trainers without laces), dark soles near the ground no longer mirror the sky (125 had
  grey ones), and a bright sock is no skin (`hasHueOf` in `src/bake/shoeCollar.ts`, 145). The 18 shoe tests pass; not seen in pictures yet.

## Gloves

A gloved hand used to become a bare hand with stains, or a coat that ran down over the fingers. Now it is a garment of its own
(`photo:gloves`), which can be taken off and leaves the hand in the person's own skin.

- `src/bake/gloveFind.ts` tells from the photo whether the hands are gloved. It looks at the pose marks of wrist and fingers, not at
  the fitted mesh, which can be off by centimetres for a hand the network could not read. The middle of the hand has to be cloth of
  a colour far from the skin of the face, an outline of the size of a hand has to come free of its surroundings, and it has to end
  at the wrist or differ from the sleeve. A bare hand on either side, a pocket, a bag or thin evidence: no gloves at all. A hidden
  hand follows the one that is seen. `withHands` then gives those pixels to the hand, so that the clothes no longer take them.
- `src/bake/gloveShape.ts` makes the sheet: hand and wrist of the render mesh, smoothed (no nails, no wrinkles) and lifted 1.4 mm.
- `src/bake/glove.ts` paints it: the photo where the mesh lies on the glove in the photo, the plain colour of the glove elsewhere,
  creases as quick changes only, slow ones as light. `src/scan/build.ts` calls it; with gloves there are no watches.

## Boots with a high shaft (Dec 25)

- The network calls the upper part of a plain black shaft "tights" or "trousers" (602: from 16 cm up, the shaft ends at 22 cm), which
  left black rags on the tights above a boot that was too low. `shaftIn` in `src/bake/shoeCollar.ts` reads the end from the colours
  when leather and leg differ clearly, for each foot, and takes the longer shaft.
- Up to 27.5 cm (`SHAFT`) the shaft is a part of the shoe now, a tube around the calf with a clean edge. Before, that ended at 20 cm
  and everything above was painted on a layer of the clothes. Only taller boots still get that layer.

## Lost bracelets (Dec 25)

`tubeOf` in `src/bake/wristTube.ts` lays the forearm out around the bone. In some people the flesh lies beside the bone by more than a
centimetre, so the arm folded over itself and had a hole right at the wrist: 141 lost three bracelets and 017 its left one. The tube
now runs through the middle of the flesh (`middleLine`).

## State on Dec 25, 08:00 UTC

- Gloves are found in 402, 403, 601 and 602 and in none of 30 other photos. The glove lies in layer 0.5, below sleeves.
- 602: both hands gloved, boots end where the photo shows them. Her block heel (about 6 cm) is still fitted as a flat sole.
- 601: her raised arm is fitted hanging down (elbow and wrist marks just miss the limits in `src/fit/start.ts`), and her boots stand on one
  thick slab (`front` 4.2 cm, `heel` 12.6 cm in `fitFeet`): probably the edge of the step below them was taken for the sole.
- 141: four bracelets and the watch are back, 017: both wrists.

## Last repairs (Dec 25, from 16:20 UTC)

- **Sandals** (`src/fit/shoeOpen.ts`): the network takes a strap across the toes for skin, so 604 was barefoot. `withStraps` finds straps by
  their colour across the foot with skin on both sides, before anything reads the view (constructor of `ScanBuilder`), and gives those pixels to
  the shoes. Found in 604 and in none of 11 others. Flip-flops and straps that run along the foot are not found: such feet stay bare.
- **Gloves on dark skin** (`gloveFind.ts`): when both networks agree that there is cloth and no hand, the colour need not differ from the face.
- **High heels** (`feet.ts`, in the middle of): 601 stood on a slab and 602 on a flat sole, because the block of a heel is a small and dark part of
  the outline. Very dark pixels count less now (shadow and black leather are one patch), and ground that is seen in front of the heel decides.
- Lab: `build/shoes/w.sh pre.ts|refit.ts keys` (code of snap/wrist), `chk.sh` prints how flat shoes and heels are told apart (`logs/chk.log`).
- **Shafts** (`shoeCollar.ts`, `shoeSkin.ts`): each shaft ends where its own foot shows it, at most 2.5 cm apart, and below its rim everything on it is leather, so
  a gold zip is no longer taken for a piece of the tights (602).
- **Bracelets that touch** (`stack` in `wristRing.ts`): a broad band without a case becomes even rings of its rows' colours, not a smeared cuff (141).
- **Note** `shoes-guessed`: given by `guessedShoes` in `build.ts` for sandals and for feet whose outline fits badly. `ScanNote` in `src/avatar/types.ts` still lacks it.
- **Zip and shaft** (`shoeTrim.ts`): the picture of a shaft follows the outline that the photo shows, row by row, so the zip of 602 runs its full height.
- **Ankle boots** (`ANKLE_BOOT`, `least`): the hue of black leather is that of the trousers above it, and 601 got a red cuff on her boots. Lightness decides now.
- `build/shoes/kv.sh keys` = kept input from the newest feet (`rf_`), then pictures `sh_<key>.png`; `renew.sh` first.
- **Socks of many colours** (`asideOf` in `shoeSock.ts`): copies of a brick pattern go sideways from row to row, so they make no columns (145); checks stay in line.
- Glove tests: dark skin with black gloves, unsure dark hands, the sheets of `gloveShape.ts` and a baked pair.
- **High heels** (`near`, `walks`, `HIGH` in `feet.ts`): a heel may win with a slightly worse outline when its cost is close, because its block is a small part of the
  outline. Not when a flat shoe explains the outline and its lifted heel leaves the ground free: people who walk in flat black boots (207) got block heels.
  Checked: 601 602 604 get heels; 017 066 174 183 207 stay flat. `build/shoes/area.sh` prints the ground below the arch.
- **Stacked bracelets** repeat their beads on the hidden side (`wristPaint.ts`): 145 beads, 141 turquoise bands. A band low on the hand still sinks into the ball of the thumb (141 left).
- **Socks taken for boots** (`sockFrom` and `huesOf` in `shoeCollar.ts`): the network saw the bright socks of 145 as shoe up to 16 cm, and they became brown boots. A sock is
  looked for before a boot is believed, on crossed legs also beside the front.
- Dec 26, 04:20 UTC — **White shoes stay white in the studio** (174, 058): white leather in the sun looks blue in its own colours, and the brightest channel, blue, was taken as the limit of how light leather can be. So
  they came out a third too dark. `takeLight` in `bake/shoeLight.ts` takes the tint off first. Test in `tests/bake/shoes.test.ts`.
