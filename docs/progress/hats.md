# Hats

Beanies, caps and hats with a brim that the photo shows on the head become a garment of their own (`photo:hat`).

**Works:** `src/photo/hat.ts` finds them (straw hat 501, felt hat 503; none of the 19 people without a hat gets one). The class network calls a hat
background, thing or cloth; the matte still counts it as person. So the place decides: on the head above the brows, no skin, no hair.

**In the middle of:** the shape (`src/fit/hat.ts`), then colours (`src/bake/hat.ts`), then `src/scan/build.ts`.
