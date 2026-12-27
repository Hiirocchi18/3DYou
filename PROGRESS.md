# Progress

This page is updated and pushed after every step, so that work can go on from here at any time, by anyone.
Newest entries come first in the log at the end.

**The goal:** upload one full-body photo, get an ultra-realistic 3D model of yourself in your own browser, then tweak,
dress, animate and enhance it. Built with parts of all four requested projects (Humanoit, charbaby, Mesh2Hair,
Handcraft). Nothing leaves the visitor's device.

## Where things stand

| Part | State |
| --- | --- |
| Photo reading (networks, pose, outline, hands, close faces) | done; lost arms and sleeves are mended, arms that a network makes up are left out |
| Body, face, eyes, teeth, skin from the photo | done; heads that look aside, smiles, make-up, glasses and masks included |
| Hair and beard from the photo | works; dyed hair, clipped hair and hidden temples are being refined |
| Clothes and shoes from the photo | work; scarves, open shirts, zips, heels and laces are being refined |
| Hats and beanies from the photo | work |
| Wardrobe, fabrics, cloth movement | done |
| Motion: clips, 64 hand animations, idle life | done |
| Studio interface, saving, export (GLB, pictures, film, hair) | done; people can say how light their skin is |
| Final check, release files, pull request | to do |

## Being worked on now

Dec 27, from 14:45 UTC. Three helpers work in lanes of their own, each saves every step together with its progress page: dressing people from photos (the slimmer figure under coats, wardrobe clothes on photo people),
hair and beard of the photo, and the whole app as a visitor meets it (motion and exports included). The lead repairs the edges of photo clothes, sunglasses, and whatever four new photos show that nobody has tuned anything for.
After that: all tests, the production build and the walks through the built site with the newest code.
Details of each part: [clothes](docs/progress/clothes.md), [shoes, gloves and wrists](docs/progress/shoes.md), [hair](docs/progress/hair.md),
the [app](docs/progress/app.md) and [body, face and skin](docs/progress/person.md). Each of these pages is saved with the code after every step.

## Next

1. Rebuild everybody with the code of all helpers, look at them once more, repair the worst.
2. All tests, production build and the end-to-end test in a browser, with the newest code.
3. `README.md`, `docs/ARCHITECTURE.md`, `docs/PHOTO.md`, `tools/README.md` brought up to date.
4. Pull request. The repository has only one branch, so a pull request needs a second one as its base.

## Known faults

- Skin beside something that hides it (mask, bracelet, sleeve) can start with a visible edge of colour.
- What a photo hides is a plausible guess: legs below the edge, the far side of the head, the back.
- WebGPU was tried in software only, with whole people from photos. Not tried yet: a real graphics card, Firefox, Safari.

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

- **Dec 27, 10:46 UTC** New since the last entry: coat, skirt, tights and shopping bags are told apart in any pose; crossed legs in slim trousers are no skirt; scarves go on behind hands; throats have no shiny ridges in studio light;
  teeth lie in the shade of the lip where the photo shows a dark slit, and stay white in a smile; no dotted line along the jaw above a high collar; a leg behind the other one wears the trousers; trousers of a photo leave together with its coat;
  poses made by hand keep their height in saved projects. Three new photos that no rule was made for are being tried.
- **Dec 27, 10:08 UTC** New since the last entry: open jackets stay open behind a hand, their shirt goes on in the middle; turtlenecks close on both sides; arms outside the photo are dressed; skirts and
  coats of a photo move with the legs; wardrobe jackets replace the coat of the photo; photos can be pasted; the waiting page tells the time left; licence texts in the credits; no line at the old hairline with another hair style.
- **Dec 26, 10:39 UTC** All 863 tests pass, the style check is clean. New since the last entry: long open coats over skirts, jackets below crossed arms, shopping
  bags leave clothes alone, walls no longer colour the edges of people, brown eyes behind glasses stay brown, white shoes stay white, calmer collars and backs,
  hair without plastic sheen.
- **Dec 26, 02:30 UTC** Saved after the usage limit. New since the last entry: hazel eyes stay hazel, lips below a moustache keep their colour, polka dots go on
  around the body, bright socks are not boots, full hair stays inside hats, no measuring tape for legs that the photo does not show.
- **Dec 25, 17:26 UTC** Eyes keep their darkness under film looks, smoky make-up stays dark in the studio, hands rest on thick clothes instead of
  inside them, a question about the lightness of skin (one photo cannot tell), arms that a network made up are gone.
- **Dec 25, 08:00 UTC** Cut-outs with lost arms are mended, round glasses stay round on turned heads, nobody gets a beard from a shadow, clothes and skin
  stand in lights of their own, so white cloth stays white. The built site made an avatar of a new photo from start to finish.
- **Dec 25, 01:33 UTC** The lens of a photo is worked out from the shoes and the floor, so people no longer lean when seen from the
  side; legs beyond the edge stand straight, forearms lie in front of the body. Own colours of skin follow what skin can be.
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
