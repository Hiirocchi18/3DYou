# From a photo to a person

How `photo/`, `fit/`, `bake/` and `scan/` turn one picture into an avatar that looks like it. The header comment of each
file explains its own step; this page is about what they agree on.

The aim is a photo-scan, not a likeness. Two rules follow from it:

1. **In the light of the photo the avatar is the photo.** Seen from where the photographer stood, in the scene "photo",
   every place that the photo shows has the colour of its pixel.
2. **In any other light it is the person.** Own colours hold no shadow, no highlight and no tint of the photo's light.
   They are what this person's skin, hair, eyes and clothes can plausibly be.

No measurement separates light from colour perfectly, and errors must not break rule 1. So own colours may be guessed,
evened out and limited freely, as long as `bake/settle.ts` afterwards puts whatever is missing into the light of that place.

## Steps

| Step | Where | Result |
| --- | --- | --- |
| Read | `photo/vision.worker.ts` | `Reading`: pose, face and hand marks, outline, classes, surface directions |
| Shape | `ScanBuilder.shape` | camera, pose, build, face; then the skin moved onto the surface in the photo |
| Clothes | `ScanBuilder.clothes` | garments as meshes with textures, bound to the body |
| Hair | `ScanBuilder.hair` | strands for head and beard |
| Paint | `ScanBuilder.paint` | textures of the skin, eyes, lips; the finished `Scan` |

Hair comes before paint because the skin has to know where it is covered. Everything after reading runs in a worker of
its own and, for tests, in Node.

### Reading

The networks are listed in `public/models/README.md`. A pose network easily mixes up arms that cross, so the hand network
first looks for hands without knowing about arms; when they are not where the arms end, the pose is read again in other
crops and in a mirror until both agree (`photo/arms.ts`).

A closer photo of the face can be given as well (`Reading.portrait`). It decides the shape of the head
(`fit/portrait.ts`), and its picture lies over that of the first photo in the tone of the first (`bake/layers.ts`).

### Camera

`PhotoCamera` is a pinhole at the origin that looks down -Z. The focal length comes from the EXIF data; without them it is
1.25 times the longer side of the photo. The size of a person cannot be seen in one photo: it is 1.70 m, or what the
person says. `scan/frame.ts` moves everything from the camera's space to the avatar's world, where the soles stand on
y = 0, and stores the way back in `Scan.camera`.

## Light

The light of the photo is nine spherical harmonics per channel, `Scan.light`, in the avatar's world:

```
photo colour (linear) = own colour × Σ light[i * 3 + c] · basis_i(normal) · band_i
basis: 1, y, z, x, xy, yz, 3zz - 1, xz, xx - yy        band: 1, 2/3, 1/4
```

`shadeWith` in `render/lights.ts` and `shade` in `bake/light.ts` are the same formula. How dark a skin is and how strong
the light is cannot be told from one photo by brightness alone. The hue can: skin gets redder with its pigment. So the
ratio of red to green decides three quarters of it and the exposure of the photo one quarter (`depthOf`).

Hues are handled as logarithms, split into `level`, `warm` = (r - b) / 2 and `rosy` = (r + b) / 4 - g / 2. Pigment
darkens skin by about 2.1 of level per unit of warm, while a shadow is darker without being warmer. That is how moles,
beards and brows are told from shadows (`bake/shadows.ts`).

What the smooth light cannot explain, such as the shadow of a chin, is light too. Each place keeps its own share of the
photo's light and its tint: `share · (e^(rosy + warm), e^(-rosy), e^(rosy - warm))`.

## Maps of the skin

| Map | Channel | Meaning |
| --- | --- | --- |
| `color` | rgb | own colour, sRGB |
| | alpha | what is on the skin: 1 skin, 1 to 0.5 fine hair of the hairline as a picture, 0.5 to 0 scalp below dense strands |
| `normal` | rgb | relief, tangent space, green up |
| | alpha | `rosy` of the light here, 191 + 100 · rosy |
| `extra` | red | highlights that were taken out of the colour, as a square root |
| | green | how far the light at this place is known; hidden places fall back to the smooth light |
| | blue | share of the light, 128 · √share |
| | alpha | `warm` of the light here, 191 + 100 · warm |

In every other scene the material ignores the channels about the photo's light, and draws highlights, pores and the
light below the skin itself (`render/SkinMaterial.ts`).

Own colours of head and neck are kept within what the skin of one person can be (`bake/even.ts`): a neutral CC0 face, bent
to the person's tone, tells how much a face varies. Moles, freckles, brows, lashes and beards are found first and spared.
Relief finer than the photo's pixels comes from the same CC0 skin (`bake/pores.ts`).

## Eyes and mouth

Eyes are a few pixels large, so white, iris, pupil and lashes run into each other. `scan/unmix.ts` draws an eye with the
blur of the photo and solves for the colours of its parts, the width of the pupil and the reflection. `scan/glint.ts`
turns the reflection into the direction of a light, so that it moves over the cornea when the avatar turns. In the light
of the photo eyes and teeth get only the share of light that gets past lids and lips there (`Scan.shade`).

`fit/lips.ts` checks the marks of the lips against the pixels: the wet line of full lips is often taken for an open mouth.

## Hairline

The photo shows best how hair begins. The first nine millimetres behind the hairline stay a picture on the skin, and
strands take over from there (`bake/roots.ts`). When the avatar wears other hair or none, the material paints this rim in
the tone of the skin.

## Live shade

Clothes, hair and arms keep the light of the photo from the skin below them. In the photo's own pose that is part of the
picture already. For every other pose `render/Shade.ts` measures in a worker how much of the sky each vertex sees, and the
material takes the difference.

## Trying it

`src/dev/scan.html` measures a photo and shows the result from any side; `src/dev/vision.html` returns a reading as a pack
for tests in Node. Judge an avatar in both scenes: "photo" beside the photo, and "studio" for the own colours.
