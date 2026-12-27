# Clothes

**Works:** shells of the clothes in the photo, textures with the cloth's own colour, the light of the photo in a map of its own
(`SurfaceMaps.light`, saved with the scan), stripes that run on around the limbs, closed skirts, calm backs. Torn jeans keep their holes, white
threads and frayed rims (`fray.ts`: every pixel decides there; alpha 64 = hole over which the mesh goes on).
New: `asShown.ts` compares every finished garment, as the photo's camera sees it, with the photo and puts the difference into its light,
so in the photo's light clothes look like the photo wherever it shows them. `rim.ts` takes the dark or blue rim, where the cloth turns away
from the camera, out of the own colour and blends the seen part into the made up one. `withoutBackground` in `fit/worn.ts`: the network took grey
leggings (183) for road, so most of the legs was made up although the photo shows them. Above a bare waist is no trouser, below no top.

Bags leave no trace on the cloth they hung over, and a skirt goes on below them (`creep` in `worn.ts`, `covered` in `skirt.ts`). Trousers go on
below shirts, tops have whole straps, but only if the photo shows some (`straps.ts`). Cuffs, stripes at hems and collars run all around, and on the
other limb too (`bands.ts`). Badges and tears at one side do not run around the back (`withoutMarks` in `back.ts`).

Shirts and jackets span the hollow of the seat, and no cloth lies inside the skin any more (`hang.ts`): narrow straps used to vanish in the
collarbones. Cloth of the photo that belongs to no garment goes to the one beside it (`adopt` in `look.ts`).

Light of the photo spreads over the surface itself (`spread.ts`), so sleeve and trunk agree where a bag's strap hid their seam (207), and the light of a scarf
does not stain the jumper beside it. A scarf goes on around the neck (`scarf.ts`).
Edges are cut along a distance (`edge.ts`) and not along a soft mask, which the coarse mesh turned into scallops. Watches are no sleeves (`withoutWatches`),
and `sortBorder` gives a bulge of the jumper back that was taken for skirt (both in `borders.ts`). A jacket that the photo shows on the legs ends at one height all around (`dropHem`).
Trousers no longer come out through a shirt: a top lies 4.5 mm off the body and trousers 2 mm (`wardrobe/scan.ts`), and trousers go on below the front edges
of an open jacket (`cutsOf`). Badges and other marks take the light of the cloth around them (`marks.ts`), so that studio light keeps their colour.
Borders are cut on a mesh that is halved three times where the border runs (`finer.ts`), so necklines, hems and armholes are smooth lines.
The straps of a top get a drawn edge on the shoulder (`strapEdge.ts`), because one row of the picture is centimetres long there.
The shirt in an open jacket is told from the jacket by its place in the middle of the chest (`inner.ts`): the shirt of 145 is white and its jacket one beige in studio light.
An open jacket is no scarf (`LONG` in `scarf.ts`), so 161 has a closed red collar. An arm that the photo hides wears the sleeve of the other one, mirrored (`sleeves.ts`: 404, 405).
A top that the photo cuts off above the hips ends in a level hem at the hip, and trousers of which only the waist shows go on to the ankles (`cutOff.ts`: 403, 404, 405).
A scarf that hangs aslant does not run around the back as a pale band (`withoutScarf`: 402). The faint tint that a filter gives the blacks of a photo is not taken for dye (`dark.ts`).
The ragged ends of trunk and legs take their light from the whole cells beside them (`glow.ts`), which had left dark dashes across the thigh of 174.
**Newest pieces:** `belt.ts`: a belt is read from the trunk as the camera sees it (`Look.glimpse`, whatever the networks call it: leather counts as skin), taken out
of the reading so that it stains nothing (`hideBelt`), and put back as a band of one width, level around the waist, in the colour that reaches furthest around
(`wearBelt`; loops and buckle stay as seen). `oneDye.ts`: both legs of trousers have the same colour at the same height, the rest is light. `cutOff.ts`
`plainLegs`: below the edge of the photo a leg is a straight tube. `hem.ts`: the hem of a shirt is a calm curve, and trouser legs end in a level ring (`levelCuff`). Trousers keep to the hips (`HIPS` in `shape.ts`), so a hand in a pocket pushes out no ledge.
`ripped.ts`: dark skin in a hole of ripped trousers counts as seen, so the hole stays open. `marks.ts` finds a badge close to the edge of what the photo shows and keeps it out of the tone of the cloth beside it.
`withoutThings` in `borders.ts`: something dark at the side of pale trousers (a rail) is no part of them.
`plainWhite` in `whites.ts`: cloth that the photo itself shows as white is not cream in the studio.
Made-up cloth takes no light from a watch or a road that shows there (`SHADOW` in `asShown.ts`). `dark.ts` compares dark cloth with the blackest other garment, so a dark green skirt stays green. `neck.ts`: no shards on collars. `glowing` in `look.ts`:
the warm glow of an arm on white cloth is light. In `cuts.ts` a thin stripe beside a hem is not mirrored into the edge any more.
Still open: the scarf of 402 is painted on the coat and not a loop of its own. The pin of 145 is only half there in studio light. The dark strap with its buckle on the dark shirt of 014 (following the strap as a straight band did not help, because it is not named as a thing of its own); the pocket square of 145 lies so close to the sleeve that it counts as sleeve and is missing in studio light; one strap of
174 is too dark in the photo's light where hair hangs over it, and has a notch on top of the shoulder.

**Coats (new):** `coat.ts`. A top that the photo shows more than 1 cm below the crotch (`coatIn`) gets a layer of its own: `clothes()` in `scan/build.ts` makes
everything twice, first without the coat (`underCoat` takes it off the legs, so the trousers are whole), then only the coat, on a tube around both
legs from `fitSkirt`. `openCoat` cuts the tube open in front between two calm lines, where the photo shows what is below (`Look.open`).
**The back of tops (new):** `falls` in `hang.ts`: cloth falls from the shoulder blades over the seat straight to the hem. An open jacket spans all of the hollow of the back, a shirt half of it (`spanOf`). Where crossed arms hide its waist it has none (`hiddenSides`).
**Crossed arms (new):** `crossed.ts` takes the piece of a sleeve off the shirt of an open jacket (145 when standing).
**Corners behind an arm (new):** `beside.ts` gives the corner of a shirt that an arm cuts off back to the shirt (141's hem climbed at the hip).
**Holes:** pale threads no longer spread as a white glow over the hidden side of the leg (`threadsOf` in `fray.ts`).
**Beside and behind a leg (new, `ground.ts`):** a yellow line of the road is no cloth (141), and scraps of a leg behind the other one give no pattern (601, 402: `Look.behind`, that leg is dressed like the other one by `mirrorSleeve`).
**Light cloth:** never more colourful than in the photo (`paleDye` in `whites.ts`: 017's shirt was mint green in the studio).
**Skirts:** the corner of a coat that hangs lower than the hem belongs to the coat (`corner` in `fit/garments.ts`: the black square on the knee of 602).
**Small:** a sleeve closes towards the hand (`CUFF` in `shape.ts`), side stripes go up to the waist (`rise.ts`), navy stays navy (`NAVY` in `dark.ts`), a hidden arm that shows only scarf or wall takes the other sleeve (`STRANGE` in `sleeves.ts`).
**Tights (new):** `tights.ts`: skin between tights is tights; a coat in front of the knee leaves no patch on them (`below` in `look.ts`).
**Denim:** `oneDye.ts` no longer tints worn pale patches.

**The tail of a jacket is no bag:** `carriedThings` in `fit/worn.ts` compares an unnamed piece with the cloth above it as well as with that beside it (145).

**Pale trousers below a pale top:** beside a bare arm the fitted arm covers a little of the hip; that no longer counts as sleeve (`sleeves` in `fit/garments.ts`, 604).
**Rose stays rose:** light cloth that is warm in the photo is not icy blue in the studio (`paleDye` in `whites.ts`, 604's satin top).

**Open shirt over a top (new):** `openShirt` in `fit/garments.ts` finds a printed or paler shirt that is worn open over another top and makes it a garment of its own
(slot `outer`). `bake/openShirt.ts`: on the trunk it begins where the top in it ends, and its print is repeated, mirrored, from the largest whole piece in the photo. The top in it is baked a second time as if there were no shirt (606).
**Open coat, not dress (new):** `overTrousers` in `fit/garments.ts`: when the colour of the shins shows on the thighs up to the crotch, it is a coat over trousers (601 was a dress over tights).
**A leg that the photo does not show at all** wears the trousers of the other one (`hiddenLeg`: 402 had one bare leg).
**A scarf on a coat ends where it ends (new):** `withoutScarf`, `settle` in `back.ts` and `softenRim` in `rim.ts` no longer blend a white scarf into the black cloth beside it.
**Shade between the legs is no black cloth (new):** `kindsOf` in `dye.ts` counts black places on a leg as its dye when the dark comes on in steps; a panel has a sharp edge. `liftShade` evens out folds that glare once shade is lit; and two cloths that run into each other without a step are one (`softly`, 604).
**A hem in front of a thigh is no patch on the tights (new):** `withoutHem` in `tights.ts` (602).
**A coat hangs further out than the leg (new):** `openCoat` moves an edge at which no coat is seen outwards (`ASIDE`), or its flap would stick through a raised thigh (402).
**Polka dots (new):** `dots.ts` finds small repeated spots; `keepMarks` keeps them, and `continuePrint` carries them around the body with an even light (603).
**Denim is one cloth (new):** `kindsOf` in `dye.ts` joins all indigo places, or a pale blue patch with a hard border stands on a thigh (604).
**Half a sleeve is a sleeve (new):** `lostSleeve` also counts the forearm (603 had lost the dots of one arm).
**A drawn edge ends at the hem** (`finish` in `cuts.ts`), or it leaves tabs below it.

**Quick look without a browser:** `q8.sh <key>` in the scratch folder `build/clothes` bakes the clothes and draws `c_<key>o.png`.

**Copied cloth:** `sew.ts` darkens copied cloth without a limit: threads of the white scarf stayed grey on the black sleeve of 402 and 601.

**Still gives the avatar away:** whitish scraps of the scarf on their right collar, the front of the coat on the hidden side
ends higher than the rest; the scarf is painted on the coat. 604: a red shade on the satin in the studio. 603: the strap of the bag and strands of hair stay as dark lines on the chest, a hole at the left shoulder. The lower edge of the belt of 102 is a little
ragged at one side; the sleeves of 141 differ and their stripes are muddled at the armpit; a small spike on the collar of 102; the bare neck of 405 above its roll neck; small notches at cuffs.
The changes for 014 (sleeve, navy, side stripe) and 017 (`paleDye`) are only proven by tests, not yet by pictures.

**Good to know**

- What the light of the photo does to white cloth is hard to tell from cream dye. If the photo itself shows white, it is white.
- Browsers are the first to be killed when memory runs out on the crowded machine: "Target crashed" is no fault of the page.
- `strapEdge.ts` must leave tops without straps alone (125): it asks whether the cloth begins above the armhole.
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
- **State on Dec 25, 17:41 UTC, when the usage limit stopped the work (saved Dec 26, 02:30 UTC, compiles, tests green, not yet looked at in pictures):** the strap of a bag and strands of hair are
  taken out of what the photo shows of a dotted top, the dots go on there (`withoutStrap` in `dots.ts`, for 603); folds of pale satin that mirror skin belong to the same cloth (`GENTLE` in `dye.ts`);
  hair beside the armhole no longer lifts the neckline (`COVERED` in `back.ts`). Next: look at 603, 605, 607 with this code.
- Dec 26, 02:58 UTC — 601's open coat and her trousers had become one dress, with bare legs on the far side. Where one leg hides the other down to the ankles, two rows of cloth at the ankles
  "proved" a skirt. `hemOf` now also says how long nobody could tell (`unseen`), and then the colours decide: red shins, unlike coat and sleeves, whose red goes up to the crotch, are trousers.
  Right with two different fits of the body. Test: `tests/fit/garments.test.ts`. Tool: `coatwhy.ts`.
- Dec 26, 03:10 UTC — 605's green skirt existed only in front: its dark folds have the colour of her black tights, so skirt and tights were taken for trousers in an open coat (12.7 % of
  the cloth above the shins, 12 % are allowed). Now only what goes on from the shins without a gap counts (`joined` in `overTrousers`, `src/fit/layers.ts`). She wears top, skirt, tights and
  shoes again, 601 keeps coat and trousers. Test with scattered folds in `tests/fit/garments.test.ts`.

**Pieces that do not belong there (new, night of Dec 26, engineer "pieces")**

- A black bag beside black trousers is a bag: `carriedThings` in `fit/worn.ts` asks whether it hangs away from the body and whether the cloth above all of its width looks like it (only then it is the tail of a jacket).
  `fit/strap.ts` follows its strap from there up to the shoulder, also below a hand or hair, and takes it out of the clothes (603). Tests: `tests/fit/strap.test.ts`.
- A belt in the colour of the top is found by the dark waistband between the two (`readBelt` in `belt.ts`), and what is wider than a loop and looks like the trousers hangs in front of it (603's woven belt was a lace hem).

**Openings (neck, shoulders, armholes, cuffs), Dec 26**

- 03:30 UTC — 607's dress has both of its shoulder straps, smooth and without loose dots. The coarse map of the limbs takes a strap on the shoulder for arm, and everything close to an arm
  was left out of the trunk because it could be a sleeve. Now that only holds for arms that wear one (`bareSkin` in `look.ts`), and a strap that reaches onto the arm stays there (`withoutCuffs`
  in `back.ts`). Where an edge runs over the seam between trunk and arm it is evened out on the mesh itself (`armhole.ts`), because the two rolls disagree there.
- Cloth lies on the shoulders and at the neck where the photo does not show it (`lieOnNeck` in `shape.ts`): the wings beside the necks of 058 and 603 were hair that had been measured as cloth.
  The neckline at the back is 1 cm lower (`COLLAR` in `back.ts`).
- Quick rounds: scratch folder `build/clothes/openings`: `snap.sh`, then `run.sh <keys>` draws `c_<key>on.png` (neck from five sides, no browser) and `nk_<key>_<part>.png`
  (photo, tone, labels, how far the cloth stands off before and after, edge).
- Nobody wears trousers on an arm: what shows beside a wrist hangs behind it (`lower` in `look.ts`, 604's blue ring at the wrist was a piece of her jeans, no bracelet).
- Deep folds of pale satin are reached in steps of shade, and count as the same cloth (`DEEPER` in `dye.ts`, 604's red patch in the studio).
- Trousers get wider down the leg only slowly (`WIDENS` in `shape.ts`), against the step below the hips where the photo ends (603).

- Dec 26, 03:34 UTC — **An open coat is no dress** (403): in a photo that ends above the knees an open coat over a shirt hangs across both legs like a dress, and people who wear a dress
  get no trousers, so the avatar stood there with bare legs. `wornOpen` in `src/fit/layers.ts`: one cloth at both sides of the trunk and another one between them all the way from the hip to
  the chest is worn open (403: ten bands out of ten). Only where the photo itself shows no legs below the hem. Tests in `tests/fit/garments.test.ts`.
- 03:43 UTC — A wide sleeve that hangs in front of a plain trunk leaves no stripes, shade or black gap on it any more (`underSleeve.ts`, 058; not yet looked at in pictures). The band of a neckline is read and
  painted in rings around the opening, so it also goes on beside a V (`cellsAt` in `bands.ts`), and the shade of the chin beside a dark collar is no cloth (`withoutChin`, 141). A collar that hair
  hides for a stretch does not dip there (`withoutDips` in `neck.ts`: the black spike beside the neck of 601 and 402). The ends of sleeves lie closer (`closeCuffs` in `shape.ts`).
- What hangs beside the body no longer spreads along the soft outline of arms, legs and hair (`thickOf` in `worn.ts`): it took a centimetre off the sleeves of everybody with a bag (000, 017, 141, 207).
  Bags in the colour of the clothes are found when they are large and hang free (014).
- The straps of a backpack that hides behind the person are bands in another hue beside the armholes, with the same coat on both sides (`backpackStraps`, 405). A lapel lies between two garments and stays (302).
- A scarf goes on around the neck, but not over shoulders whose plain cloth is seen (`share` in `aroundNeck`, `scarf.ts`; 605's green patch where the strap was).
- Trousers have no ledge at the hips (`bake/ledge.ts`): cloth that stands off more than its surroundings allow comes in.
- Sleeves are of one dye with the trunk: a blue shade on them is light (`oneDyeSleeves`, 405).
- At the border to another garment a cell that differs much from the cloth tells nothing about its light (`UNLIKE` in `asShown.ts`): the hem of the coat left dark smudges on 602's tights in the photo's light.
- The tails of a coat have no side stripes (`drawStripes` in `stripe.ts`): the red trousers beside 601's and 402's coat were taken for one, which was drawn up to the chest as a black rectangle below the scarf.
- A vest under an open jacket does not come out of its sleeve (`onlySleeve` in `coat.ts`, 606's black patch on the raised arm).
- A plain top above a plain skirt of a very different colour are two garments even if a scarf shares the colour of the skirt (`plainlyTwo` in `divide.ts`): 605 had become a dress whose back was white down to the hem.
- Left: 402's black patch at the hip, then the rest of the gallery.
- Dec 26, 03:52 UTC — **Tops hang over trousers** (403–405, 606, 607): clothes of the photo lay in the layers 0 to 4 and trousers of the wardrobe in 18, so a jumper was stuffed into every pair of
  trousers that is not from the photo, with a wide waistband around it. `hangsOver` in `bake/cutOff.ts`: a top, coat or jacket that ends lower than 15 cm above the crotch lies in layer 20 and above
  (`OVER`), over trousers and below the jackets of the wardrobe, and so does every top that the photo cuts off. Cropped and tucked ones stay below the waistband. A skirt that takes tops into its
  waistband takes that of the photo, too (`workshop.ts`). Scans saved before keep their old layers. Tests in `tests/bake/cutOff.test.ts` and `tests/wardrobe/fit.test.ts`; lab: `waist.ts`, `layered.ts`.
- 03:52 UTC — Stripes on a sleeve are followed although they run aslant to its hem, so all of them go on behind the arm and on the hidden sleeve (`slantOf` in `bands.ts`, 058). 141: the black patch at the collar is gone, its black band goes on all around (looked at).
- 03:56 UTC — Tried and taken out again: not trusting narrow tongues of cloth between strands of hair (`withoutTongues`): the neckband of 058 went with them and the neckline fell to the armholes.
  A top with sleeves goes over the shoulders wherever hair hides them (`overShoulders` in `neck.ts`, 403: a slit between the front and the back of her coat).
- Dec 26, 03:58 UTC — **The top in an open shirt has no made-up sleeve** (606): the tank top went on below the shirt from the trunk down to the hand and came through as black cloth at the raised arm,
  while its other arm was bare. `bareTwin` in `bake/sleeves.ts`: an arm on which the photo shows no cloth of the tops goes bare when the other one does. And an open jacket always lies over the
  top in it, although both are made by themselves (`build.ts`). Test in `tests/bake/sleeves.test.ts`; lab: `coatwhy.ts` prints layers and arms, `onarms.ts` counts cloth on arms.
- 04:00 UTC — Light cloth that hair leaves almost black between its strands keeps its place, but gets the usual colour (`withoutDarkGaps` in `neck.ts`): the dark blue smudge beside the neck of 058 is gone.
- 04:05 UTC — 603 looked at from five sides: neckline and cuffs lie on the body, no flaps, no black inside. A sleeve of which the photo shows little takes the bands of the other one, moved to where its
  own traces of them are (`movedBands` in `bands.ts`, right sleeve of 058, not yet looked at).
- Dec 26, 04:05 UTC — **A coat beside shopping bags stays whole** (401): the network was only half sure about its lower panels and half sure tied them to the bags, so both went. `sameCloth` in `fit/worn.ts`:
  cloth goes on from where the network is sure as long as its colour does, and only what is left can be a bag. Tests in `tests/fit/worn.test.ts`; lab: `classes.ts` draws what the network says.
- 04:09 UTC — 403 looked at: no slit at her shoulder any more. The edge of a collar that nobody sees is evened out (`quietEdge` in `neck.ts`, ragged under the hair of 601).
- Dec 26, 04:20 UTC — **An open jacket below crossed arms is no skirt** (703): its lower half lies in the shade and is darker, so it was cut off and became a skirt with bare legs. `jacketGoesOn` in `fit/layers.ts`:
  one dye at both sides, the hue of the sleeves, and another cloth between them all the way down. **Black bags** that the network calls cloth hang beside the body and touch nothing that is worn (`looseCloth` in
  `fit/worn.ts`, 401). Tests in `tests/fit/{garments,worn}.test.ts`.
- 04:13 UTC (pieces) — **Coat tails and sleeves behind shopping bags come back** (401): where the network sees nothing but bags, cloth goes on from sure cloth in its colour if what hangs beside the body does not have that colour
  (`clothBehind` in `fit/worn.ts`). `sameCloth` needs cloth rather than bag beside the body, or a black bag beside black trousers became trousers. Lab: `pieces/cwx.sh` draws what counts as carried, old and new. Not yet seen on the avatar.
- Dec 26, 04:19 UTC — **Nothing beyond the edge of a photo counts as cloth**: the square around a person can reach beyond the photo, where the last row of pixels is repeated for the networks, and `findGarments` read
  hems and skirts from those rows (703). **A skirt below an open coat** (401) is looked for between the sides of the coat (`coatSides`, `hemOf(…, leaves)`), and the coat hangs around it in a layer of its own as it does
  around trousers. What is left of a bag beside a bare leg is no legwear (`oneLegBare`). **Trousers stay off the arms** (062: a strip of the jeans beside the hand became a ring around the wrist, `offTheArms` in
  `bake/sleeves.ts`). Tests in `tests/fit/garments.test.ts` and `tests/bake/sleeves.test.ts`.
- 04:21 UTC — 058 looked at: stripes go on behind both sleeves, the blue neckband is back (the search for stains under a sleeve took it: it now begins at the middle of the armhole), no wings beside the
  neck. Cloth lies closer where the neck becomes the shoulder (`SLOPE` in `shape.ts`).
- 04:23 UTC (pieces) — 401's coat is whole again (seen). An open jacket whose sides show only narrowly has no pale bands on its back (`withoutShirt` in `bake/back.ts`), a sheer blouse that looks like skin stays blouse instead of
  turning into the jacket (`withoutPeeps`). 702: the pocket and the strip with buttons of an open shirt are no sleeve of a crossed arm (`crossed.ts`), and the shoulder beside a sleeve is taken from the photo (`bake/shoulder.ts`). Tests in
  `tests/bake/{jacket,shoulder}.test.ts`. Being looked at: 702, 602, 405, 601, then 401 again.
- 04:24 UTC — The pale rows of a knitted band join its strong ones (`joinBands` in `bands.ts`, sleeves of 058).
- Dec 26, 04:27 UTC — **The wall behind somebody no longer colours their edges**: a photo mixes the outermost pixels of a person with what is behind them, and those few pixels cover a wide strip of the avatar (017 had a
  yellow line down both sleeves in front of a yellow shutter, 145 a blue one on the shoulders). `bake/fringe.ts` compares every pixel within six of the outline with the pure colour further inside and with the wall
  outside; what lies between the two loses its worth and is made from the cloth or the skin beside it. Folds and shade do not count, only a hue that moves towards the wall, or light of a paler wall on dark cloth.
  An **open jacket below crossed arms** (703) is known although it is lit from one side only and its rim shines (`SHADED` in `fit/layers.ts`). Tests in `tests/bake/fringe.test.ts` and `tests/fit/garments.test.ts`.
- Dec 26, 10:43 UTC — **An open coat hangs outside of the skirt below it** (401): both tubes were laid on the same outline and came through each other in rags. The coat now keeps clear of the skirt at rest and in
  the pose of the photo (`under` in `fitSkirt`). Test in `tests/fit/skirt.test.ts`.
- Dec 26, 10:49 UTC — **No holes in a skirt below an open coat** (401): `press` looked for the cloth above from the surface that carries hanging cloth. That surface can lie outside of the cloth, so it looked inwards, met
  the back of the coat, and the front of the skirt was cut away as hidden. For hanging cloth the way out is now the one away from the middle of the body (`hangs`, `SWING` in `src/wardrobe/layers.ts`, test
  `tests/wardrobe/layers.test.ts`). A patch that the networks take for skin in a sheer blouse is compared with the closest certain cloth, also when its edge is uncertain (`beyond` in `src/bake/back.ts`).
- Dec 26, 10:49 UTC — The production build has passed both walks through the browser: without a photo, and with a photo plus a close-up of the face (the first time for that path).
- Dec 26, 10:55 UTC — **Tops that end at the waist stay off the legs** (062 had one pink leg: a pale spot of the jeans was read as the top): `offTheLegs` in `src/bake/sleeves.ts`. **Sheer blouses are whole** (401):
  a patch that the networks take for skin, but that has the colour of the cloth around it, is shown as in the photo (`sheer` in `src/bake/back.ts`), and hidden places inside a blouse take its colour and not that of the open
  coat (`calm` in `bridge`). Only cloth on the skirt surface counts as hanging (`SKIRT_VERTS`), and it keeps its distance to the legs when a coat presses on it.
- Dec 26, 11:01 UTC — **Black leather gloves at night** (401): the network called them "other things", and the street behind was as dark as they were. `findGloves` now lets
  such a thing count when no network sees a hand or skin there and its shape is that of a hand, and tries a second time within the outline of the person. Checked on 30 people:
  only the five who wear gloves have some (401, 402, 403, 601, 602).
- Dec 26, 11:07 UTC — **Both legs of one pair of trousers have one colour** (062): the photo showed a hand's breadth of each leg, and a small lit spot coloured one of them down
  to the ankle. Beyond the last row that the photo shows, `backOf` now goes over to the usual colour of the garment (`ENDS` in `src/bake/back.ts`).
- Dec 26, 11:07 UTC — Taken back: `withoutTips` for hems (saved at 11:01). The measured hem of 401's skirt has no tip, and the rule cut off one half of an open coat.
- Dec 26, 11:14 UTC — **No hole in an open shirt** (702: bare shoulder between T-shirt and denim shirt). Two causes: `openFront` drew the edge of the shirt along its outermost
  place within 6 cm, even across cells where the photo shows the shirt itself; now it stays there. And a T-shirt whose sleeves are hidden by the shirt counted as sleeveless, with wide
  armholes: `hiddenSleeves` and `shortSleeves` (`src/bake/sleeves.ts`) give it the sleeves of a T-shirt, which also shows when the shirt is taken off in the studio.
- Dec 26, 11:22 UTC — **No scraps of the inner cloth in the armpits** Cloth below a jacket is left out, but in the armpit no outer cloth lies right above it, so patches of it stayed there and came out below a raised arm (702's T-shirt, 27–89 cm² each; also wardrobe outfits such as a long-sleeved shirt below the field jacket, 116 cm² each). Such islands now go when the outer cloth lies around them in more than 81 % of all directions; cuffs and collars that show reach at most 78 %. `src/wardrobe/layers.ts`, test in `tests/wardrobe/fit.test.ts`.
- Dec 26, 11:31 UTC — **The collar of an open shirt seen from inside** Beside the neck 702's photo shows the shaded inner side of the denim collar, which was read as the T-shirt below. That drew the T-shirt up to the nape like a turtleneck. What begins higher beside the neck than the neckline of a T-shirt now belongs to the shirt, down to where that shows from outside, and at the back the top begins 1.6 cm below the collar over it. A top whose own high collar shows below bare skin stays as it is. `collarInside`, `belowCollar` in `src/bake/openShirt.ts`, three tests; checked on 702 and 606, the two people with an open shirt.
- Dec 26, 11:55 UTC — **Armholes of tops without sleeves run as in the photo** (607: the strap of the black top had a thin neck below the shoulder and a jagged armhole). A wide strap goes on over the seam between
  trunk and arm, but its outer edge was drawn along that seam, and evening it out made it thinner still. Now `strapEdges` lets the edge leave the trunk where the photo shows it on the arm, `armholes` measures how far
  each point lies from the edge in space (over the seam, not cell by cell on two maps) and evens the edge out along itself only, which cannot make a strap thinner, and `openArms` keeps cloth that the photo shows at a
  grazing angle. Checked with 607, 606, 183 and 062 from five sides; three new tests, which fail with the old code.
- Dec 26, 12:12 UTC (coats) — **A coat in the colour of skin is whole** (303: black band around the hip). The network took a piece of the salmon coat for a bare hip, so nothing was worn there on all sides.
  `skinlikeCloth` (`src/fit/skinlike.ts`, used in `readWorn`) gives such a patch back when its colour goes on from sure cloth without an edge and it does not touch skin beyond the trunk. A doubt about the pattern
  of a scarf that is smaller than 1.5 cm² is no carried thing any more (`SCRAP` in `worn.ts`: it cut holes into her scarf). Checked by numbers on 18 people: nobody else changes. Next: brown jacket of a portrait
  (704), coat over red trousers (402).
- Dec 26, 12:20 UTC (coats) — **Red trousers in an open black coat stay trousers** (402: a red miniskirt instead of the left half of the coat). What shows between the sides counted as a skirt because one leg stands in
  front of the other. `trousersBetween` (`src/fit/layers.ts`): the same clear hue far below that is no skirt. Now both halves hang down to one hem (seen from five sides).
  **An open jacket in a portrait** (704): where the photo shows only its collar, `openShirt` now takes the middle from the neckline (`neckOf`), not from the shoulders, one of which is cut off, and
  believes a pale shirt in a jacket of quite another hue (`OTHER_HUE`). The jacket is then a garment of its own, open down to the hem, with a whole T-shirt in it. Being looked at with the new pose of the lead.
- Dec 26, 12:15 UTC (coats) — **Front edges of open jackets have no step at the hip** (145): `openCoat` draws one edge through the trunk and the tube below it, and `goesUnder` lets the trousers go on 3 cm below the
  jacket. **A scarf or a shirt ends where it ends** (402's grey stain): `crispPieces` (`src/bake/pieces.ts`) gives each hidden cell between two cloths of one garment to one of them. **A coat between two lights has one
  colour** (303 salmon and pink): `oneCoat` (`src/bake/twoLights.ts`). A sleeve in other light than its twin is kept (`whole` in `lostSleeve`). Being looked at on 303, 145, 402, 704.
- Dec 26, 12:35 UTC (coats) — Seen on 303, 402, 145, 704, 602, 403, 404 from five sides: all coats and jackets whole and open, one colour. **No hand on 602's sleeve**: an upper arm that points at the camera shows
  only its folds, so it gets the sleeve of the other arm (`folds` in `lostSleeve`). **No grey bands around the back** (303, 403): `pieceNear` in `back.ts` tells the mixed edge of a scarf or shirt from the coat.
  **403's grey shirt is not blackened at its edge**: `settleCloth` and `evenRim` took the shirt for a jacket in lamp light (`LAMP` in `dye.ts` and `rim.ts`), and `withoutSleeves` its flecks for a sleeve (`SOLID`). Next: 403 again, 601, 405, 058.
- Dec 26, 12:45 UTC (coats) — 403 seen again: plain grey shirt in a black jacket, no smears. 601, 404, 405, 058 seen: whole, small blurs left. **No blocks of grey beside a scarf** (402, 601): the blurred edge of a scarf is
  no sample for the hidden side (`mixed` in `crispPieces`), and `sew` does not carry the weave over the edge from one cloth to the other (`jumps`). Next: look at 062, 183, 401, 017, 174 for harm, then full builds.
- Dec 26, 12:55 UTC (coats) — Looked for harm on 062, 183, 058, 401: none; 401 has her long open coat over the skirt, without the pale bands on the back. Known and left: 401's skirt hangs lower where the bag was, one stripe of
  058's sleeve is broken, a thin grey line beside the scarf of 402 and 601 on her left. Full builds of 303, 402 and 602 with the final code are running (`coats_<key>.pack`).
- Dec 26, 13:08 UTC (coats) — The full build of 303 showed that her right forearm had stayed salmon and looked bare: since the change of 12:35 the trunk is even before `oneCoat` looks, and its search only began with left against right. It
  now also begins with one sleeve against the rest (SLEEVE .06) and lets the line run along an armhole; two sleeves of one dye stay as they are. Test in `twoLights`, false with the old code.
- Dec 26, 13:17 UTC (coats) — Full build of 402 seen from the front in both lights: coat, scarf, shirt and red trousers as in the photo, a narrow teal strip beside the scarf on her left stays. `oneCoat` leaves 183, 401, 402 and 601 alone.
  303 with the last change was seen without hair and hands only; 602 was not built in full.
- Dec 27, 09:42 UTC — **An open jacket stays open behind a hand** (703: the white shirt in an open jacket was lost behind the hand at the chin and the crossed arm, so the jacket looked like a dark turtleneck). Three causes:
  a narrow strip of shirt beside the lapel counted as a stain at the edge (`withoutScraps` in `look.ts`; it stays now if the garment shows more of that cloth elsewhere), the hidden middle between two seen pieces of shirt was
  filled with jacket (`openBehind` in the new `src/bake/opening.ts`: from piece to piece run two edges, and where the photo shows only one of them the other mirrors it), and the band of the collar ran on over the throat
  (`runBands` ends at the shirt, `Back.shirt`). A closed jacket, stripes, a print on the belly and a pocket square are left alone (tests). Seen on 703 from five sides: dotted shirt from the collar down to the hem.
- Dec 27, 09:50 UTC (looks) — **A skirt behind a shopping bag hangs plainly** (401: notch, hole and hanging corner). Three causes. The street between skirt and bag was inside the person's mask, so the skirt was as wide
  as both (`besideThings` in `src/fit/worn.ts` gives it to nobody). The edge of the bag counted as the edge of the skirt and pulled the cloth back to it (`behindThings` in `src/fit/skirt.ts`: behind a bag goes on what is closest
  beside it). And beside a bag cloth ends at its side, which was read as a hem further up (`doubt` in `levelled`). **In a step the skirt goes around both legs** (`taut` in `src/fit/skirt.ts`): it follows the mean of them, so it passed through the middle of
  each, was pushed out on any side and hung in rags with a corner; now what is inside a leg comes out to the hull of the two, in order. Places between the legs that end far above both sides are no hem (`unfolded`). **Tights below a short dress in a long coat stay tights** (602: a printed, ragged strip at the hem): the hem was measured
  at the longer side of the coat (`upward` in `src/fit/garments.ts`). Known and left: 405's strap needs clean cloth on both sides to be found (`usual` is null on one side), it stays on the coat as in the photo.
- Dec 27, 09:58 UTC — **A collar goes around the neck where a hand, hair or the dark hides one side** (602's turtleneck: on her left side the neck was bare and the knit black). The dark gap between neck and collar looks like skin
  to the networks, and that held the edge of the collar down. Skin at the neck that is darker than a quarter of the usual one now says nothing (`withoutDeepShade` in `src/bake/neck.ts`), and a collar reaches as high there as on the
  other side if the photo shows it on that one (`likeOtherSide`), with the colours of that side. Lit skin still keeps every neck open. Tests: a collar half hidden, half in the dark, and an open one.
- Dec 27, 10:06 UTC — **Arms outside the photo are dressed** (504, over the shoulder: a blouse with long sleeves in the photo, bare arms on the avatar). A sleeve that the photo does not show was taken from the other arm; when it shows neither,
  both stayed bare. Cloth that reaches an armhole without any skin beside it now goes on as a plain sleeve in its usual colour that stands off a little (`plainSleeves`, `easeSleeves` in `src/bake/sleeves.ts`). A top that shows the shoulder
  stays without sleeves.
- Dec 27, 10:20 UTC (looks) — **The hidden leg wears the trousers** (402 had one red and one bare leg): the photo showed nothing of it but a bit of the shoe, so it became a boot up to the hip, which was then cut off. Now it is
  made like the other leg (`mirrorSleeve`), also below an open coat (`onBothLegs` in `src/bake/ground.ts`).
- Dec 27, 10:11 UTC — **A scarf goes on behind the hands** (303: a pink patch of coat on the chest between two pieces of scarf). `openBehind` had found the scarf and given up, because its pattern has threads in the colour of the coat, its ends hang
  apart and a dark slit far below counted as more of it. Now cells amid the scarf belong to it, only what lies beside hidden places can speak against an opening, and it ends where the photo shows the coat closed. 602, 402, 145, 404, 405 and 504
  are untouched by the rule, 703 stays as it was. Seen on 504 from five sides: long sleeves, collar all around.
- Dec 27, 10:17 UTC — **Crossed legs in slim trousers are no long skirt** (601: with the new pose the red trousers in the open coat became a torn skirt). Cloth between the sides of an open coat that covers both legs without a gap was a skirt. Now it is
  trousers when it is no wider than one leg along the shins (`narrowAsALeg` in `src/fit/layers.ts`, less than 19 cm; 601 has 9 to 16 cm). Lab: `which.ts` with `GIN=1` keeps the inputs of the garment finder, `gin.ts` replays it in five seconds.
- Dec 27, 10:17 UTC — **No strip of jacket across the throat** (703). The opening of a jacket only gets wider towards the neck, and a gap of a few rows between two pieces of shirt no longer ends it.
- Dec 27, 10:27 UTC — **Coat, skirt, tights and shopping bags are told apart in any pose** (401: with the new pose, which differs by a centimetre, her skirt became trousers and a black bag a trouser leg). Three rules stood on the edge.
  Sheer tights were judged in bands of three centimetres, some cloth and some skin: now they are worn without gaps (`dressedBands` in `src/fit/worn.ts`). Bags are looked for before the legs are dressed, because tights beside a bag tied it to
  the clothes. And a skirt in an open coat is also told by where it ends (`endsOnLegs` in `src/fit/layers.ts`: other colours on the legs and an outline that jumps inwards, a shadow does only one of the two), not only by eight calm centimetres
  below the crotch. 402, 404, 145, 601, 602 and 605 stay as they were. Lab: `WORN=1` in `which.ts` stops after the reading of what is worn, `wmpic.ts` and `ginpic.ts` draw both steps for several poses side by side.
- Dec 27, 10:54 UTC — **A pencil skirt over tights in an open coat stays a skirt in the whole build too** Since sheer tights are worn without gaps, two legs that touch each other went on below the skirt as one piece, as narrow as one leg, and the rule for
  crossed legs in slim trousers took all of it for trousers (401; the bench had missed it, its inputs were older). `skirtBetween` in `layers.ts` now looks for a hem first and judges only what is above it. Everybody else whose inputs are kept (601, 605, 602, 402, 404,
  145) is unchanged. One test more.
- Dec 27, 11:01 UTC — **No earring twice** Where the photo hides one side of a collar, it goes up as on the other side, and took the colours from there cell by cell. An earring, a strand or a fold in the light appeared a second time as a skin-coloured patch beside the
  neck (602). The filled piece now has the middle colour of the cloth over there (`evenCollar` in `neck.ts`). One test more.
- Dec 27, 11:11 UTC — **A laptop under the arm is no part of shirt and trousers.** The network that names things has no word for it and says `background`, in the middle of the person; that was given to the clothes, and shirt and trousers wore a ragged white patch (802). `heldThings` in `worn.ts`: a thick piece of such background that lies on clothes of another colour and touches a hand is carried, together with what looks like it around it and what stands out behind the hand. A belt is too thin for it, a hole between arm and body lies against the street. Among the 41 people it is only true of 802. Tests: a laptop is found, a belt, a thing without a hand and one in the colour of the clothes are not.
- Dec 27, 11:20 UTC — **A scarf on a coat is filled from the scarf, the coat from the coat.** Hidden places are composed of patches from the visible side, and a patch of the black coat could lie on the white scarf of the same garment (601): a dark tile with straight edges, or a ragged border. `clothsOf` in `quilt.ts` tells the two cloths of a garment apart by the jump in brightness between them, and each is composed on its own. Test: with a white stripe on black cloth no hidden cell points at the other cloth (2,462 did before); one cloth in a shadow stays one. Open for 601: pink streaks of the scarf on top of the right sleeve.
- Dec 27, 14:57 UTC — **Necklines and hems are even lines** (801: a V-neck with scallops of a centimetre and a half). Right at the edge of a garment the shell of all clothes drops to the skin within one triangle, and this step zigzags along the mesh.
  Every garment is now cut out of a sheet of its own that goes on beyond its edge at the height of the cloth beside it (`sheetOf` in the new `src/bake/sheet.ts`). The edge is evened out by distances on that sheet instead of on the unrolled cloth, where every
  triangle is stretched differently (`evenOnBody` in `edge.ts`), and the mesh is cut on the even line itself (`CUT`), not three millimetres beside it. Tests: a line that is straight on the body and a zigzag on the roll; a slanted neckline over a coarse mesh.
  Lab: `linewhy.ts` lays the edge of every step on the photo, `zpic.ts` draws the relief of the sheet.
- Dec 27, 15:13 UTC — **No holes along the armholes** (802: dark specks where the sleeves begin, made by the step before this one). A sleeve and the trunk have a picture of their own each, which is read between its cells, and beyond the last cell there was nothing.
  The mask goes on for three cells beyond the end of a part now (`pastTheEnd` in `edge.ts`, with a test). Of 462 points on the seams of 802's shirt 137 were cut away, now 2. Lab: `seamholes.ts` counts them for any scan.
- Dec 27, 15:39 UTC — **The collar of a shirt goes around behind the neck, and plaid stays plaid.** Seen from behind, a polo shirt or a jacket ended in the plain neckline of a jumper. Beside the neck the photo tells which one it is: collars reach at least
  6 mm above the usual neckline there, jumpers stay below it (15 people measured). Then the cloth stands up behind as well, 1.8 to 3.2 cm (`STANDS` in `back.ts`), and `foldBehind.ts` lays the edge of the fold around the back with a little shade below it (test).
  Seen on 102 (polo) and 802 (open shirt) from five sides; the seen part of the collar tells itself where it ends. Left: 703's jacket is too dark for the fold to show.
  **Plaid** (804's trousers): `dotsOf` takes the bright crossings of a plaid for polka dots, and `withoutStraps` then took every red square for a strap that lies on the cloth. What covers more than a fifth of a garment, or lies on it more than 16 times, is its pattern (`MOST`, `SEVERAL` in `dots.ts`, with a test).
- Dec 27, 15:40 UTC — **A cream sweater is cream, not mint** (804 at sunset). The light is measured on the skin, which was in warmer light than the clothes, so what is left as the dye of the wool was a cold green. `paleDye` in `whites.ts` knew this only for
  opposite colours (icy blue where the photo shows rose). Now light cloth keeps to the photo as soon as the two are not shades of one colour (`SHADE`, with a test on 804's numbers), and all limits of the rule are soft.
- Dec 27, 15:43 UTC — **A bare strip of belly stays bare** (804: 3 cm between a short sweater and the trousers, which had grown up to the sweater). `withoutIslands` drops small areas of skin on the trunk, because most of them are fingers. Now it asks first
  whether the skin goes along the border of two garments over at least half of the width in which both are seen (`isWaist` in `borders.ts`, with a test: strip, half a strip, fingers, a hand on a dress).
