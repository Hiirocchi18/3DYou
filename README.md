# 3DYou

Turn one full-body photo into a realistic, rigged 3D avatar that stands, looks and is dressed like the person in the
photo. Then change it: shape, face, hair, clothes, skin, light and movement. Take it with you as a picture, a film or a
model for other programs.

Everything runs in the visitor's browser. There is no server, no account and no tracking, and the photo never leaves
the device.

![Three made-up avatars from the examples in the app: one in a hoodie and jeans, one in a suit, one in a summer dress](docs/pictures/avatars.webp)

These three are made-up examples from the app, not people.

## How it works

1. **Reading the photo.** Six small networks find the body, the face, the hands, hair and clothes, the outline of the
   person and the direction of the surface at every pixel. They are part of this site (146 MB) and are downloaded once,
   when the first photo is chosen.
2. **Shaping a body.** The MakeHuman body, 13,380 skin vertices on one skeleton of 52 bones, is fitted to what was
   found: camera, pose, build, face, and finally the fine shape that sliders cannot express.
3. **Clothes, hair, colours.** Clothes are cut from the photo and follow the body from then on. Hair is grown as
   strands along the hair in the photo. The light of the photo is measured and taken out of the colours, so that the
   avatar can stand in any other light.
4. **The studio.** three.js draws the avatar with WebGPU, or with WebGL 2 where there is no WebGPU. The first thing you
   see is the pose and the light of the photo, with the photo one tap away for comparison.

Three questions come before the measuring: height, build and skin tone. All can be left out. They help where a photo can
only guess, and so does a close-up of the face.

What it cannot do: one photo shows one side. The back, hidden hands or feet and everything under loose clothes are
estimates, and the app says so. It works best with a sharp photo from head to shoes, arms a little away from the body.
It makes adults only, always dressed.

## Built on four projects

| Project | What 3DYou uses of it |
| --- | --- |
| [humanoit](https://github.com/azakhary/humanoit) | Its garment builders run on your avatar's own body and make many of the clothes in the wardrobe. Styles in the hair catalogue come from its hair designer. |
| [charbaby](https://github.com/directed-games/charbaby) | It showed the way from reference photos to a rigged character, with Blender and a large graphics card. 3DYou goes that way in the browser with its own fitting, and uses charbaby's shaders for skin, tear line, eye shade, teeth and gums. |
| [mesh-2-hair](https://github.com/vibegameengine/mesh-2-hair) | Turns hair meshes into strands: for the catalogue, and for a hair model of your own. It also writes the hair exports: Alembic groom, curves and hair cards. |
| [handcraft](https://github.com/kevintngo/handcraft) | All 64 hand animations, for each hand, fitted to the proportions of your hands with its retargeting. |

The files taken from them are in `vendor/`, unmodified, with their licences. The `ORIGIN.md` in each folder names the
version and what uses it.

## Run it

You need a current Node.js (developed with version 22).

```
npm install
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run build` | Checks the types and builds the site into `dist/` |
| `npm run preview` | Serves `dist/` for a last look |
| `npm test` | Unit tests |
| `npm run lint` | Code style |
| `node tests/e2e/studio.mjs dist photo.jpg` | Walks through the built site in Chromium: every tab, undo, saving and opening projects, offline use, and the whole way from a photo if you name one. Needs Playwright. |

## Publish it

`dist/` is a folder of static files with relative links. Copy it to any host with HTTPS, at a domain root or in a
sub-folder such as GitHub Pages. It is about 215 MB; no file is larger than 21 MB.

- For GitHub Pages the repository has a workflow that somebody has to start by hand: under *Settings → Pages* choose
  *GitHub Actions* as the source, then under *Actions* pick *Publish on GitHub Pages* and *Run workflow*.
- No special settings are needed. The networks are faster with several processor threads, which browsers allow only
  with two headers (`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp`). If the
  host does not send them, the service worker adds them.
- After the first visit the site works offline, with everything that was used before.
- A content security policy in the page forbids every connection to another origin.

## Browsers

The app needs a current browser with WebAssembly and WebGL 2, and uses WebGPU where it exists. It is developed and tested
in Chromium; it uses nothing that Firefox or Safari lack on purpose, but has not been tested there yet. A photo
takes a few minutes, during which the page can stay in the background. Measured without any graphics card, on four
processor cores that were busy with other work: eight minutes from the button to the avatar on the stage, with about
five minutes of processor time.

## What you can take with you

- **GLB** with skeleton, 52 face units and movements, **USDZ** for viewing in a room, **OBJ** and **STL** for sculpting
  and printing, the textures as PNG
- **Hair** as Alembic groom, curves or cards
- **Pictures** up to 4K, also without a background, and **films**
- **Projects** in the browser or as a `.3dyou` file. A project contains the photo, so share it with care.

## Find your way around the code

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the modules and the rules, [docs/PHOTO.md](docs/PHOTO.md) how a photo
becomes a person, step by step, [docs/DESIGN.md](docs/DESIGN.md) the look, the words and the way the app treats people.

## Licences

Everything shipped is under MIT, BSD, Apache-2.0, ISC, OFL or CC0. [THIRD_PARTY.md](THIRD_PARTY.md) lists every part with
its notices. From MakeHuman only the public domain data is used, none of its code. From humanoit only the code is used,
none of its artwork or models.
