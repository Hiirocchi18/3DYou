# Tools

Scripts that make the files in `public/assets` and `public/models`. Nobody needs them to run or build the site: what they
make is part of the repository. They are for changing the body, the wardrobe, the hair catalogue or the movements.

## Sources

The scripts read upstream projects from `.sources/`, which is not part of the repository. `SOURCES=/other/folder` names
another place. They only read data there; nothing is run from it.

| Folder | What it is | Licence of what is used |
| --- | --- | --- |
| `mpfb2` | `github.com/makehumancommunity/mpfb2` at `30c159e4632c`: base mesh, rig, shape targets in `src/mpfb/data` | CC0 (the data; its code is GPL and is not used) |
| `makehuman-assets` | The pack *MakeHuman system assets* of the MakeHuman community, unpacked: skins, teeth, brows, clothes, hair | CC0 |
| `faceunits01` | The pack *Face units 01* by Mika Suominen from the same place | CC0 |
| `mesh2motion-app` | `github.com/mesh2motion/mesh2motion-app` at `342da1495689`: body movements | CC0 (the movements) |
| `handcraft` | `github.com/kevintngo/handcraft` at `af2c578e6489`: hand movements | MIT |
| `humanoit` | `github.com/azakhary/humanoit` at `c00e22008417`: garment builders and hair designer (copies in `vendor/`) | MIT (the code; its artwork and models are not used) |
| `mesh-2-hair` | `github.com/vibegameengine/mesh-2-hair` at `c60789fc6383`: hair meshes to strands (copy in `vendor/`) | MIT (without its GPL submodule) |
| `charbaby` | `github.com/directed-games/charbaby` at `cc93f6225e5e`: shaders for skin, teeth and hair (copy in `vendor/`) | MIT |

## Scripts

Run them in this order when the base mesh changes, because each one reads what those above it wrote.

| Command | Writes |
| --- | --- |
| `npm run assets:body` | `body.pack`: base mesh, skeleton, sliders, face units, landmarks of the face |
| `npm run assets:suit` | `suit.pack`: texture layout for clothes that are cut from a photo |
| `npm run assets:head` | `head/`: teeth, tongue, brows, edges of the lids, and the masks that the skin shader reads |
| `npm run assets:skins` | `skins/`: skins for avatars without a photo and for the places that a photo does not show, pores |
| `npm run assets:motion` | `motion/`, and the lists in `src/motion/*.json` |
| `npm run assets:wardrobe` | `wardrobe/`: clothes and shoes made from MakeHuman meshes |
| `npx tsx --tsconfig tsconfig.test.json tools/build-hair.ts` | `hair/`: styles that do not grow from a recipe |
| `npx tsx --tsconfig tsconfig.test.json tools/build-previews.ts` | `previews/`: small pictures of movements, poses and hands. Needs Playwright with Chromium |

- `seat-landmarks.ts` corrects `data/mediapipe-to-hm08.json`, which tells where on the body the 478 landmarks of the face
  network lie. Run `assets:body` again afterwards.
- `check-glb.ts avatar.glb` lists what is in an exported model and everything that breaks the rules of glTF.
- `compress-models.py` rebuilds the compressed networks in `public/models` from the published originals. The files there
  are split into parts of 20 MiB at most, because many hosts refuse larger ones; their checksums are in
  [public/models/README.md](../public/models/README.md).

## Lab

`lab/` holds the scripts with which avatars were compared with their photos while the photo pipeline was made. They expect
readings of test photos in a scratch folder and are kept as a record and a starting point. See
[lab/README.md](lab/README.md).
