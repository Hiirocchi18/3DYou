# Shoes and feet

**Works:** feet are moved to their place in the photo (`src/fit/feet.ts`), shoes are built on a last with sole, heel, toe box and
collar (`src/bake/shoe*.ts`, `src/fit/shoe.ts`), both shoes share what one of them shows.

**New (Dec 24):** the foot fit starts from the best flat stand as well as from the best turn, so feet that point far outwards
(141) and feet that cross (145) are found. High heels are taken when they explain the outline clearly better and the ground
below the arch is seen (125, 000). Feet may be up to a fifth shorter than the body fit thinks.

Shoes are closed meshes now: all sheets meet point for point, only sandals have edges. The foot and the tights around it
(clothes are fitted to that surface) are made as long as the shoe is and lie 5.6 mm below the leather. That removed the grey
bars, the pieces behind the heel and the white holes at the toes.

**In the middle of:** height of the sole from the line between sole and upper, light of the photo on shoes, straps of sandals,
shaft of boots (000, 207).

**What the next person must know**

- `wardrobe/scan.ts` pushes every vertex of a photo garment at least 2 mm away from `model.tights`, and folds a hem along every
  open edge. A lining that lies closer than that to the foot comes through the leather, so whatever moves the foot
  (`fit/shoeFoot.ts`) has to move the tights as well, and a sheet with an open edge gets a hem that shows.
- Shoes carry no `maps.light` yet. Without it the leather weave of `wardrobe/material.ts` is drawn at full strength, as light
  dots on dark shoes.

**Still gives the avatar away (Dec 24):**

1. 125: ragged straps, the block heel is a closed wedge.
2. 145: crossed feet become one lump; the sock's colours lie on the shoe.
3. 141: black and white of the canvas shoe is smeared, pieces stand behind the heel.
4. 183, 174, 058: grey bars inside the collar.
5. 000: black fringe along the top of the boots.
6. 207: laced boots are too low, the shaft is missing.
7. 066: dark ring at the ankle of the knee boots.
8. 014: white holes at the toes.
