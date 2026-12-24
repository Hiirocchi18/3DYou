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

**In the middle of:** pictures of the finished avatars of 506 and 501, then 503, then the fallback from the wardrobe for 502 and 505.

**Good to know**

- The head view of a face in profile can miss most of the head (505): the pose is simply wrong there (shoulders above the nose).
- When the face fills the whole photo (502), the matte takes a dark beanie for background, and no hat is found.
- Reading a photo needs 4 GB of memory; it crashes the browser when others are at work.
