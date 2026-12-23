# Humanoit

Source: https://github.com/azakhary/humanoit at commit c00e22008417296d5a76f9c634ca7b3a8dabbcdd
Licence: MIT (LICENSE, AUTHORS)

`clothing/` holds files of `src/clothing/`, unmodified: the garment builders this project uses and the modules
they import. They import three.js, which the app provides. `clothing/eyewear/` keeps the folders of `src/` for
the glasses, because their builder imports `src/head/projection.js`.

`src/wardrobe/humanoit.ts` runs the builders on the visitor's own body. `src/wardrobe/build.ts` then fits,
layers and rigs what they make.
