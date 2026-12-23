# Mesh2Hair

Source: https://github.com/vibegameengine/mesh-2-hair at commit c60789fc63832fad98aeb936698229a21e87273e
Path: `packages/plugin-mesh2hair/src/mesh2hair/`
Licence: MIT (LICENSE)

These files are unmodified: the stages that read a sculpted hair mesh, solve the flow of its surface and trace
strands on it, and the writers for Alembic, OBJ, JSON and hair cards. They import three.js, which the app provides.
Nothing of the GPL-licensed studio engine of that repository is part of this folder or of this project.

`src/hair/mesh2hair.js` is the only way in. `src/hair/fromMesh.ts` runs the stages and grows full strands along the
flow they find; `src/hair/exports.ts` calls the writers; `tools/build-hair.ts` uses the same path for the catalogue.
