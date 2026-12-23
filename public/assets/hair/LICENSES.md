# Hair assets

`*.pack` files are built by `tools/build-hair.ts`, the pictures by `tools/lib/hair/thumbnails.ts`.

- `french-bob`, `layers`, `soft-waves`, `ringlets`, `ponytail`, `bun`, `braid`: written by the hair designer of
  Humanoit, MIT, copyright Avetis Zakharyan and contributors, https://github.com/azakhary/humanoit
  (licence in `vendor/humanoit/hair/LICENSE`), then fitted to the head of this app.
- `textured-crop`, `swept-bob`, `shag`, `high-ponytail`, `sleek-long`: from the hair meshes short02, bob01, bob02,
  ponytail01 and long01 of MakeHuman, released as CC0 1.0 in September 2020 by Data Collection AB, Joel Palmius
  and Jonas Hauquier, http://www.makehumancommunity.org. Turned into strands with Mesh2Hair, MIT,
  copyright VibeGameEngine, https://github.com/vibegameengine/mesh-2-hair (licence in `vendor/mesh2hair/LICENSE`).
- All other styles have no file: they grow from recipes in `src/hair/recipes.ts` (MIT, this project).
- `*.webp`: pictures of these strands on the average avatar of this app. Its skin comes from CC0 MakeHuman assets,
  see `public/assets/skins`.
