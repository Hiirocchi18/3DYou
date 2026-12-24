# Progress

This page is updated and pushed after every step, so that work can go on from here at any time, by anyone.
Newest entries come first in the log at the end.

**The goal:** upload one full-body photo, get an ultra-realistic 3D model of yourself in your own browser, then tweak,
dress, animate and enhance it. Built with parts of all four requested projects (Humanoit, charbaby, Mesh2Hair,
Handcraft). Nothing leaves the visitor's device.

## Where things stand

| Part | State |
| --- | --- |
| Photo reading (networks, pose, outline, hands, close faces) | done |
| Body, face, eyes, teeth, skin from the photo | done; heads that look aside, smiles, glasses and masks included |
| Hair and beard from the photo | works; edges and loose locks are being refined |
| Clothes and shoes from the photo | work; studio colours, smooth edges and laces are being refined |
| Hats and beanies from the photo | first version, being looked at for the first time |
| Wardrobe, fabrics, cloth movement | done |
| Motion: clips, 64 hand animations, idle life | done |
| Studio interface, saving, export (GLB, pictures, film, hair) | done; the walk through every control is under way |
| Final check, release files, pull request | to do |

## Being worked on now

Four helpers since Dec 24, 18:12 UTC: [clothes](docs/progress/clothes.md), [hair](docs/progress/hair.md), [hats](docs/progress/hats.md) and after
them [hands](docs/progress/hands.md) with [shoes](docs/progress/shoes.md), and the [app](docs/progress/app.md). The lead works on
[body, face and skin](docs/progress/person.md). Each of these pages lists what is left and is saved with the code after every step.
An independent judge looks at each part when its helper is done.

## Next

1. Repair what the judges find.
2. Production build and the end-to-end test in a browser, with the newest code.
3. `README.md`, `docs/ARCHITECTURE.md`, `docs/PHOTO.md`, `tools/README.md` brought up to date.
4. Pull request. The repository has only one branch, so a pull request needs a second one as its base.

## Known faults

- Skin beside something that hides it (mask, bracelet, sleeve) starts with a visible edge: in work.
- Hands that the photo does not show end up on the chest (405) or at the shoulder (402).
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

- **Dec 24, 18:20 UTC** Everybody is being rebuilt with the newest code. Smiles end where the teeth begin, skirts have a dark
  inside, sleek long hair stays long. Four helpers started on what still gives the avatars away.
- **Dec 24, 03:20 UTC** All twelve test people rebuilt and looked at; the faults of each are in `docs/progress/`. The light of the
  photo on clothes is saved with the scan now. Three helpers started, all save every step.
- **Dec 24, 02:44 UTC** Hair tab: "Kind of hair" for hair from the photo (as in the photo, straight, wavy, curly, coily, braids,
  locs), saved in projects. All test people are being rebuilt with the newest code; photo 183 now has the right pose.
- **Dec 24, 02:40 UTC** The three builders for hair, clothes and shoes had stopped at the usage limit. Their code compiles,
  every test passes (194 without hair, 64 for hair), and all of it is committed (24ca121).
- **Dec 23, 15:20 UTC** Larger pose network, hands as witnesses for crossed arms, camera of the photo view, `docs/PHOTO.md`.
- **Dec 23, 14:54 UTC** Hairline of the photo on the skin, plausible own colours of the face, averaged still pictures.
