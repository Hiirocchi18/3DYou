# Hats

Beanies, caps and hats with a brim that the photo shows on the head become a garment of their own (`photo:hat`).

**Works:** `src/photo/hat.ts` finds them (straw hat 501, felt hat 503; none of the 19 people without a hat gets one). The class network calls a hat
background, thing or cloth; the matte still counts it as person. So the place decides: on the head above the brows, no skin, no hair.

The shape (`src/fit/hat.ts`): a crown over the skull and, for caps and hats, a brim, placed by a dozen numbers (tilt, height, width, droop) so that the
outline in the photo's camera is that of the photo; then every direction gives way to the outline. `src/bake/hat.ts` colours it: what the photo shows,
mirrored ring by ring to the far side, shade of more than a centimetre goes into the light. `src/bake/hatOn.ts`: the hair builder gets a photo without the hat,
with short hair where the scalp below it is, and `pressHair` keeps all strands under the cloth. `src/scan/build.ts` only calls these.

**New:** a beanie that sits high and leaves only a narrow arch is found too (506). The square around the head grows when what is worn on it does not fit
(`withRoom`: 501 by a fifth, 505 to the most allowed; all people without a hat keep theirs). The stored readings are older than that.

**Beanies** (506) lie on the skin at their edge, end at the nape, and what the photo does not show is the same cloth in ribs (`weave` in `src/bake/hat.ts`).

**What cannot be copied** (502, 505): `findHat` returns a `rough` hat, `spareHat` picks beanie, cap or fedora of the wardrobe in the measured colour, and the scan
carries it as `spare` until `firstOutfit` puts it on. `spare` is not saved with the scan (that needs `src/avatar/types.ts` and `src/project/scan.ts`), only with the outfit.

**Hands behind a hat** (501): `src/fit/hatArms.ts` turns forearms away from the camera when the hat hides their hands.

**Seen in pictures (19:12 UTC):** 506, 501 and 503 look like their own hats from all sides, in both lights. 502 gets a dark beanie of the wardrobe.
None of the 19 people without a hat gets one.

**Left**

- Most important: without his beanie 506 has a shaved head with thin stubble. The hair is there (48000 strands) but only `PRESSED` = 5 mm deep (`src/bake/hatOn.ts`) and too thin to hide
  the scalp. Next step: 12 to 15 mm there (`pressHair` keeps it under the cloth), or a hair tone on the scalp below the hat.
- The hats of the last pictures were put into older scans (`lab/hats_rebake.ts`); a whole new scan with the final code was not run.
- `spare` belongs into `Scan` and `project/scan.ts`: when a project is opened again and set back to the photo, a hat of the wardrobe is missing.
- 505 and 502 are far off as persons (pose and outline are wrong), whatever they wear. A new reading of 505 with the larger head view was not tried.
- Fingers of 501 came through the brim a little; the forearm now lies 7 cm further back, not yet seen in a picture.
- A white ribbon on a dark hat is dark in studio light (`sun` in `paint`).

**Good to know**

- The head view of a face in profile can miss most of the head (505): the pose is simply wrong there (shoulders above the nose).
- When the face fills the whole photo (502), the matte takes a dark beanie for background, and no hat is found.
- Reading a photo needs 4 GB of memory; it crashes the browser when others are at work.
- Dec 27, 11:05 UTC — **No false hat on somebody who looks aside.** A man on the phone (802), with full hair and his head turned by 50 degrees, was given a beanie: the strip above the forehead in which a hat is guessed lay in front of his head, on the wall. The strip and the dome now lie over the crown, which is found from the middle of the ears. Nobody else among the 41 people changed. Test: the wall in front of a turned head is no hat, a cap on it still is.
