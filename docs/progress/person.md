# Body, pose, face and skin

**Works:** body and face fitted to the photo, crossed arms read with the help of the hands, skin with the photo's light in a map of
its own, eyes, lashes, lips, plausible own colours under any other light.

**Still gives the avatar away (Dec 24):**

1. Studio light: outer halves of brows get pale (183, 174), because the landmarks miss them. *(being worked on: `src/bake/brows.ts`)*
2. Teeth are too bright and too visible between slightly open lips (161, 174, 207).
3. Eyes in the photo's light are darker than in the photo (000, 066, 161); 058 gets greenish irises, 017 brown ones instead of light.
4. Hands in pockets (017, 000) lie outside; 145's lower hand belongs under the other arm.
5. 014: a mask over the face is taken for skin; a clear message is missing.
6. 303 (half-turned head): the far half of the face is poor.

**Steps**

- Dec 24, 03:20 UTC — Beards keep their colour in every light (checked on 017 141 145 161). Single hairs around a beard were taken for a
  shadow, which pulled the whole beard into the shade; now dark skin beside a beard counts as hair (`STUBBLE` in `shadows.ts`). The hue of
  brows and beards is read from the photo per lightness, and never bluer than a mixture of skin and grey hair (`hairTone` in `even.ts`).
  Lips under a moustache have the contrast of the photo again (145: −1.09, photo −1.14, before −0.33).
