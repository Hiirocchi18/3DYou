# Progress

This page is updated and pushed after every step, so that work can go on from here at any time, by anyone.
Newest entries come first in the log at the end.

**The goal:** upload one full-body photo, get an ultra-realistic 3D model of yourself in your own browser, then tweak,
dress, animate and enhance it. Built with parts of all four requested projects (Humanoit, charbaby, Mesh2Hair,
Handcraft). Nothing leaves the visitor's device.

## Where things stand

| Part | State |
| --- | --- |
| Photo reading (networks, pose, outline, hands) | done; crossed arms are now read correctly |
| Body, face, eyes, skin from the photo | done; at close range the skin looks like a photo-scan |
| Hair from the photo | works; round two (finish, kinds, regrowth) is in the code, waits for a look at all test people |
| Clothes from the photo | works; round two (dye, stripes, borders, glow) is in the code, waits for a look |
| Shoes from the photo | works; round two (collars, straps, heels) is in the code, waits for a look |
| Wardrobe, fabrics, cloth movement | done |
| Motion: clips, 64 hand animations, idle life | done |
| Studio interface, saving, export (GLB, pictures, film, hair) | done; last full run of the end-to-end test is older than the newest code |
| Final check of the whole app with large photos, release files, pull request | to do |

## Being worked on now

1. Arms that cross the body lie at the right depth (test photo 183).
2. A look at all twelve test people with the newest hair, clothes and shoes; fix what still gives the avatar away.

## Next

1. "Kind of hair" chooser (straight, wavy, curly, coily, braids, locs) in the Hair tab. The code that regrows hair is in
   `src/hair/regrow.ts` and `src/hair/kind.ts`; the field `hair.kind` in `src/avatar/spec.ts`, its check in
   `src/project/check.ts` and the control in `src/ui/studio/panels/HairPanel.tsx` are missing.
2. Teeth between slightly parted lips are too bright in studio light (`src/render/HeadParts.ts`).
3. Clear message when a mask covers the face.
4. Closer photo of the face: run the whole way once in a browser.
5. Interface: small screens, dark mode, keyboard and screen reader.
6. Whole-app check with large photos, build, end-to-end test, `tools/README.md`, `docs/ARCHITECTURE.md`.
7. Pull request. The repository has only one branch, so a pull request needs a second one as its base.

## Known faults

- Photo 303 (half-turned head): the far half of the face is poor, a bald patch, long hair in front of the shoulder missing.
- Photo 302: coat too dark, bun and a loose lock missing.
- Bare waists (058, 174): check the back for a red rectangle and a black strip in studio light.
- Bare scalp: a crease in the relief.
- Not tried yet: a real graphics card, WebGPU on hardware, Firefox, Safari.

## How to go on

```
npm install            # once
npm run dev            # the app, http://localhost:5173
npm run typecheck && npm run lint
npx vitest run tests/<folder>      # in groups: photo render project scan studio ui | bake fit | body core export motion wardrobe | hair
npm run build && node tests/e2e/studio.mjs
```

`docs/PHOTO.md` explains how a photo becomes a person, `docs/ARCHITECTURE.md` who owns what, `docs/DESIGN.md` the look.

## Log

- **Dec 24, 02:40 UTC** The three builders for hair, clothes and shoes had stopped at the usage limit. Their code compiles,
  every test passes (194 without hair, 64 for hair), and all of it is committed (24ca121).
- **Dec 23, 15:20 UTC** Larger pose network, hands as witnesses for crossed arms, camera of the photo view, `docs/PHOTO.md`.
- **Dec 23, 14:54 UTC** Hairline of the photo on the skin, plausible own colours of the face, averaged still pictures.
