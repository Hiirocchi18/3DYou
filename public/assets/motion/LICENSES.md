# Motion assets

All files here are built by `tools/build-motion.ts`.

- `clip-*.pack`: animations of Mesh2Motion, CC0 1.0 (public domain). Source:
  https://github.com/mesh2motion/mesh2motion-app at commit 342da14956893dab0d2a4687588c2ce09f423e01.
  Its `LICENSE-CC0.MD` says: "All 3d models, blend files, rigs, animations CC0 1.0". The code of that project
  (MIT) is not used. Changed: carried over to our skeleton, loops closed, resampled and compressed.
- `clip-idle.pack` is our own work.
- `hands.pack`: the 64 performances of Handcraft, MIT, Copyright (c) 2026 Kevin Ngo. Source:
  https://github.com/kevintngo/handcraft at commit af2c578e6489afe88bf5dcc092a5da5cac11be68. Licence and
  notice: `vendor/handcraft/LICENSE` and `vendor/handcraft/NOTICE`. Changed: one hand, 30 frames per second.
