# Handcraft

Source: https://github.com/kevintngo/handcraft at commit af2c578e6489afe88bf5dcc092a5da5cac11be68
Licence: MIT, Copyright (c) 2026 Kevin Ngo (LICENSE). It builds on three.js (NOTICE).

`retarget/adapter.js`, `retarget/fit.js` and `retarget/glb.js` are unmodified. The `.d.ts` files beside them
were added for TypeScript. The curves in `public/assets/motion/hands.pack` are the 64 takes of
`library/hands.glb`, reduced to 30 frames per second for one hand by `tools/build-motion.ts`; names and groups
come from `library/catalog.json`, still moments from `preview/views.js`.

`src/motion/hands.ts` hands the curves and the visitor's own hand to `adapter()`, which also keeps fingers apart.
