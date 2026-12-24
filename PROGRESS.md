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

Three helpers work on [hair](docs/progress/hair.md), [clothes](docs/progress/clothes.md) and [shoes](docs/progress/shoes.md) of the
photo, the lead on [body, pose, face and skin](docs/progress/person.md). Each of these pages lists what is left and is saved with
the code after every step. The whole-app check comes after them.

## Next

1. Teeth between slightly parted lips are too bright in studio light (`src/render/HeadParts.ts`).
2. Clear message when a mask covers the face.
3. Closer photo of the face: run the whole way once in a browser.
4. Interface: small screens, dark mode, keyboard and screen reader.
5. Whole-app check with large photos, build, end-to-end test, `tools/README.md`, `docs/ARCHITECTURE.md`.
6. Pull request. The repository has only one branch, so a pull request needs a second one as its base.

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

- **Dec 24, 03:20 UTC** All twelve test people rebuilt and looked at; the faults of each are in `docs/progress/`. The light of the
  photo on clothes is saved with the scan now. Three helpers started, all save every step.
- **Dec 24, 02:44 UTC** Hair tab: "Kind of hair" for hair from the photo (as in the photo, straight, wavy, curly, coily, braids,
  locs), saved in projects. All test people are being rebuilt with the newest code; photo 183 now has the right pose.
- **Dec 24, 02:40 UTC** The three builders for hair, clothes and shoes had stopped at the usage limit. Their code compiles,
  every test passes (194 without hair, 64 for hair), and all of it is committed (24ca121).
- **Dec 23, 15:20 UTC** Larger pose network, hands as witnesses for crossed arms, camera of the photo view, `docs/PHOTO.md`.
- **Dec 23, 14:54 UTC** Hairline of the photo on the skin, plausible own colours of the face, averaged still pictures.
