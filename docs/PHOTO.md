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

Someone whose face fills the photo is too large for the person finder, so it looks a second time from further away.

Head and body are read as two square views. The head view is the finer one and blends into the whole view over the outer
12 % of its size (`Shot.read` in `bake/shot.ts`), so that no border of a square shows on arms or chest.

A closer photo of the face can be given as well (`Reading.portrait`). It decides the shape of the head
(`fit/portrait.ts`), and its picture lies over that of the first photo in the tone of the first (`bake/layers.ts`).

### Camera

`PhotoCamera` is a pinhole at the origin that looks down -Z. Its lens matters more than one would think: through a wrong one the
floor below a person tilts, and somebody who stands straight in the photo leans when the avatar is seen from the side. The
focal length comes from the EXIF data (`photo/exif.ts`). When the photo does not name it (`fit/lens.ts`), the size of the person tells
which one to expect, because people are photographed from a few metres away; after a rough fit the shoes tell how the floor lies,
and the lens through which an upright person stands upright on that floor is used for the rest (`throughRightLens` in `scan/build.ts`).

The size of a person cannot be seen in one photo: it is 1.70 m, or what the
person says. `scan/frame.ts` moves everything from the camera's space to the avatar's world, where the soles stand on
y = 0, and stores the way back in `Scan.camera`. Both soles stand on one floor: `fit/feet.ts` turns legs and feet until they
do, `fit/ground.ts` tilts the floor by the few degrees that no photo tells, `fit/shoeStance.ts` lifts the avatar into its shoes, and in the compare view it stands exactly where the photo has it.

### Body, face and hands

`fit/start.ts` finds a first pose from the marks, `fit/body.ts` the build and the pose by least squares with outline,
marks and what is usual. Parts of the body beyond the edge of the photo count neither for nor against a pose. `fit/face.ts` moves the controls of the face, and `fit/skin.ts` then every point of the skin onto the
relief that the photo shows (`fit/depth.ts` integrates the surface directions). Skin that lies outside of the person in the photo is pulled
back to the outline (`fit/evidence.ts`), unless it hangs beyond the edge of the photo, where nobody knows. `fit/unfold.ts` smooths skin that
folded over.
`fit/tuck.ts` moves seen hands onto their marks and puts hidden ones into pockets or below the other arm.

### The figure under loose clothes

The fit of the body expects about a centimetre of cloth, so a coat becomes a stout body. As long as the coat is worn that is
right: this body looks like the photo, and nothing about it changes. Without the coat it would be wrong. `figureOf` in
`fit/figure.ts` estimates the build a second time. Slice by slice of trunk, arms and legs it asks what made the outline there: bare
skin and close clothes tell the shape of the body, loose ones only how large it can be at most, and an average build fills in
the rest. Head, hands, feet, height and every joint stay where they are. The figure is worked out from the finished `Scan`, so
nothing is stored for it and saved avatars have it as well. The studio (`studio/session.ts`) shows it wherever a loose garment of
the photo is not worn, in the same picture in which the clothes change, and takes its measurements from it.

## What the photo hides

An avatar turns around, a photo does not. Everything out of sight is completed from what is known of the same person.

- **The other half** (`fit/complete.ts`). A head that looks aside shows one half of the face. The far half is the mirror
  image of the near one, but first `leanOf` takes out what both halves have in common: that is how the head is held, and
  mirroring it would tear the face apart. The copy begins gradually at the edge of what is seen. Brows, lashes and beards come
  in pairs as well (`bake/twins.ts`): where only one half is seen the other gets its mirror image, and where both are seen
  their skin gets the same tone, because what makes one half darker or greener is the light. Brows that glasses or a
  fringe hide on both sides are usual ones.
- **Arms and legs.** The pose network gives marks for every limb, also for one it cannot see. An arm of which neither elbow nor
  hand is seen hangs down (`withoutImagined` and `hangUnseen` in `fit/start.ts`), and legs whose ankles are not seen stand straight
  below the hips (`standUnseen`).
- **Skin that was covered.** Its own colour goes on from the skin around it (`bake/skin.ts`), and so does the light
  (`bake/beyond.ts`). Things held in a hand are not painted onto the fingers (`bake/held.ts`).
- **Glasses and masks** (`photo/covers.ts`). Both are found by their shape and colour over the marks of the face. Neither is
  measured as relief, or a lens would press the nose flat. Glasses are traced and worn as a garment of their own
  (`fit/glasses.ts`, `bake/glasses.ts`), with lenses that bend and reflect. The face below a mask is at rest.
- **Hats** (`photo/hat.ts`, `fit/hat.ts`, `bake/hat.ts`). No network knows hats: what sits on the head above the brows, belongs to
  the person and is neither skin nor hair is one. A drafted beanie, cap or hat is bent until its outline is that in the
  photo. The hair below it is grown short, and appears when the hat is taken off.
- **Clothes from behind** (`bake/back.ts`), **legs and feet outside the picture** and shoes from the sides that nobody saw: they go on
  with the colours, stripes and knit of the front.

## Clothes

`fit/garments.ts` reads from classes, colours and edges which part of the body wears what. `fit/shell.ts`, `drape.ts` and
`skirt.ts` give each piece its shape around the body, `fit/register.ts` moves it onto the outline in the photo. `bake/unroll.ts` lays every
sleeve, leg and trunk out flat; there `bake/look.ts` parts cloth from light, `bake/dye.ts` finds the one colour of each cloth, and
`bake/stripe.ts` and `marks.ts` keep stripes, prints, buttons and seams. `bake/sew.ts` puts the pieces together again, with hems that
follow the photo (`bake/borders.ts`, `edge.ts`, `rim.ts`).

The networks know a dozen kinds of clothes and get many of their borders wrong. What they mix up has a step of its own:

- **Between two pieces.** A belt is one level band around the waist (`bake/belt.ts`), a scarf goes on around the neck instead of
  lifting the jumper up to the ears (`scarf.ts`), the shirt in an open jacket is told by its place and not by its brightness
  (`inner.ts`), and straps of tops get smooth edges (`strapEdge.ts`).
- **Holes.** Skin in ripped trousers lies in deep shade. It is found by what surrounds it (`ripped.ts`), and the frayed rim keeps the
  photo (`fray.ts`).
- **What the photo cuts off.** A top that goes on below the edge of the photo gets a level hem (`cutOff.ts`), a coat its second sleeve
  (`sleeves.ts`), and `scan/outfit.ts` adds plain clothes for the parts of the person that the photo does not show, so that nobody
  is ever undressed.
- **Behind.** `quilt.ts` composes the back from pieces of the front: only the detail is copied, relative to the calm tone around it.

What light does to cloth is told apart in the same way as on skin. White cotton has to come out white in the light that was found
on the skin (`whites.ts`), both legs of trousers have one dye (`oneDye.ts`), and all that is missing to the photo then goes into the light
of that place (`glow.ts`, `asShown.ts`), from where it spreads to the places nobody saw (`spread.ts`).

Shoes have their own way. `fit/shoe.ts` shapes a last around the foot and `fit/shoeFoot.ts` pushes the foot back into it, because the
outline in the photo is that of the shoe. `bake/shoeSheet.ts` lays upper, sole, tongue and laces out flat, `shoeSkin.ts` paints them, from
the other shoe or the other side where one is hidden, and `shoeLight.ts` parts leather from shine. Straps, shafts, cuffs and socks
have files of their own (`shoeStraps.ts`, `shoeCollar.ts`, `shoeCuff.ts`, `shoeSock.ts`).

Watches and bracelets are found on the skin of the forearm laid out flat, as bands with skin on both sides (`bake/wristFind.ts`), and become
things that can be taken off (`wrist.ts`).

## Hair and beard

`hair/fromPhoto.ts` follows the lines of the hair in the photo from the scalp to the tips, in locks that lie on the head, the
shoulders and the back, and goes on behind the head with the same length and curl. Strands take the colour of the photo, cleaned of
its light (`hair/photoColor.ts`). Hair combed flat is told from clipped hair by whether it hangs down. A kind that was read
wrongly can be chosen in the app and is grown again (`hair/regrow.ts`).

## Light

The light of the photo is nine spherical harmonics per channel, `Scan.light`, in the avatar's world:

```
photo colour (linear) = own colour × Σ light[i * 3 + c] · basis_i(normal) · band_i
basis: 1, y, z, x, xy, yz, 3zz - 1, xz, xx - yy        band: 1, 2/3, 1/4
```

`shadeWith` in `render/lights.ts` and `shade` in `bake/light.ts` are the same formula. How dark a skin is and how strong
the light is cannot be told from one photo by brightness alone. The hue can: skin gets redder with its pigment. So the
ratio of red to green decides three quarters of it and the exposure of the photo one quarter (`depthOf`), and no cloth may reflect more than white cotton does (`clothedDepth`). Its hue comes from the middle tones (`hueOfSkin`),
and is pulled a third of the way to that of usual skin, because warm film looks make everybody orange (`TRUST`). On 34 test people
this guess is off by 7 in L on average, and by up to 20. So people can say on the questions page how light their skin is
(`src/scan/tones.ts`); then their word replaces `depthOf`, and what is left over is light.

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

Own colours of head and neck are kept within what the skin of one person can be (`bake/even.ts`): a neutral CC0 face without
the folds and wrinkles of whoever was painted (`bake/neutral.ts`), bent to the person's tone, tells how much a face varies. Moles, freckles, brows, lashes and beards are found first and spared.
Relief finer than the photo's pixels comes from the same CC0 skin (`bake/pores.ts`).

## Eyes and mouth

Eyes are a few pixels large, so white, iris, pupil and lashes run into each other. `scan/unmix.ts` draws an eye with the
blur of the photo and solves for the colours of its parts, the width of the pupil and the reflection. `scan/glint.ts`
turns the reflection into the direction of a light, so that it moves over the cornea when the avatar turns. In the light
of the photo eyes and teeth get only the share of light that gets past lids and lips there (`Scan.shade`).

The own colour of lips comes from their darker half, because the lighter one shines. Lips in deep shade, such as below a
moustache, mirror more of the white around them than they scatter; they get the red back that bare lips have (`lipTone` in `bake/seen.ts`).

`fit/lips.ts` checks the marks of the lips against the pixels: the wet line of full lips is often taken for an open mouth,
and in a smile the marks run over the teeth. There the lips end where their red gives way to white. `photo/teeth.ts` measures
which share of the opening is upper teeth, lower teeth and dark. `fit/mouth.ts` moves the edges of parted lips to where the photo
has them, closes the lips at rest, and sets the rows of teeth, solid pieces of natural size, to show just that. What the teeth
keep of their brightness in any other light is `Scan.shade.enamel`.

Lids are dark for three reasons: brow and nose keep the light away, lids are darker than other skin, or they are painted. How
much the shape of the face shades them is known (`reachOfLight`), but the sun also makes hard shadows that a smooth light does
not have. Those are as deep on the lids as beside them, so the darkest tenth of the skin within 4 cm of an eye tells what a
shadow can be in this photo (`bake/lids.ts`). What is darker than both, on both halves of the face, is the person's own colour
(`makeUp` in `bake/even.ts`), and an eye that the photo hides gets the make-up of the other one. In studio light the
cornea mirrors the main light, and eyes behind narrow lids or thick lashes stay a little darker (`render/eyes.ts`).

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
