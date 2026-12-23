# Humanoit hair studio

Source: https://github.com/azakhary/humanoit at commit c00e22008417296d5a76f9c634ca7b3a8dabbcdd
Licence: MIT (LICENSE). `hair-studio/lock-curl.js` comes from GroomLab, Apache-2.0 (GroomLab-LICENSE.txt, GroomLab-NOTICE.txt).

These files are unmodified parts of `src/`: the hair designer (`hair-studio/design/`), the author that turns its
locks into fibres, the step that settles them on a body, and the modules they import. They import three.js and,
for the designer's checks, zod. They run while the asset files are built and are not part of the app.
No artwork, model or groom of Humanoit is included.

`tools/lib/hair/humanoit.ts` calls them; `tools/build-hair.ts` writes the result to `public/assets/hair/`.
