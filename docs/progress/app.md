# The app around the avatar

Start page, measuring, studio, dialogs, saving, export, and the build.

## Works now

Round eleven (Dec 27, from 15:00 UTC). Walking the built app with 802 from the photo (195 seconds to the finished avatar) and with projects of 602, 703, 801 and 802.

- Dec 27, 15:14 UTC — **Knees that do not snap when walking** "Relaxed walk" and "Happy walk", the first ones people click, stretched the knee with 740 and 1150 degrees a second just before the heel lands, held it locked and let it buckle again;
  so did Walking with a phone, Limping and Tightrope walk. The bend is rounded over time when a walk is loaded (`src/motion/knees.ts`): the feet stay where they were, the hips go down by less than two centimetres while the heel lands.
  Seen in frames of 802 beside the old ones; it holds for exported movements too. Runs and jumps were left as they are.
- Dec 27, 15:25 UTC — **Three wrong words in the panels** The Body tab told 602, whose tights and boots are plainly in the photo, that her legs are hidden: the reading asks for the knees, and those are below a skirt. The note stays away now
  when tights, socks, or trousers with shoes came from the photo. The coat of the photo was called "Dress from the photo" on the rail; coats and jackets go by their names. The little mark for "as in the photo" lay on the first letter of the words below a slider.
- Dec 27, 15:35 UTC — **Skirts and coats move in exported files** A GLB carried the skirt in the shape it had on the stage at the moment of saving, and only bones: whoever saved while sitting got a balloon in every other movement, and in the walk the front of the skirt opened over the raised thigh.
  Now each movement is played once more with the cloth of the stage, and what the cloth does beyond its bones is written as at most 24 shapes that the movement mixes (`src/export/drape.ts`), as faces are moved: every program that reads GLB knows them.
  In 801's dress 14 shapes stay within 4 mm of the stage and add 1.4 MB to 21 MB. Hands rest on a coat there too now, not inside it. Opened again with three.js and looked at: sitting, walking, jogging, waving, at rest. USDZ, OBJ and STL hold the pose of now, as before.
- Dec 27, 15:46 UTC — **No foot jumps when a walk ends** Whoever clicked "Sitting on a chair" or "Waving hello" while the avatar was walking could see a foot that had just landed fly back by nine centimetres in one frame: the change asked anew in every frame whether that foot steps, and the walk below it had lifted it in the meantime.
  It is decided once per change now. Largest gain of speed within a frame over 13 moments of the walk: 11 m/s before, 1.5 (sitting) and 2.8 (waving) now. Measured, with a test; changes into standing and out of jogging were even before.
  The end-to-end walk now raises a hand by hand, saves, opens and compares (its new step was tried by itself, the whole walk has not run since).
- Dec 27, 15:53 UTC — **An empty stage says what it waits for** Tried in the browser: when the graphics card stops (`WEBGL_lose_context`), the app sets the stage up again by itself, and after a second loss it asks. In between the stage was empty without a word for as long as that took; the message stays now until the avatar is back.
  A full disk was tried too, with a browser that gives the site no room: "Not saved" in the bar, and a sentence that says what helps.

Round ten (Dec 27, last one before the site is shipped). Walking the built app with projects made from r1_602 and r1_703, and from a photo (whole.jpg with face.jpg).

- Skin that comes out from under a sleeve is no longer black for a moment (`src/studio/uncover.ts`): the shade below clothes stays until
  the worker has answered, so it starts nearly light.
- A photo can be pasted, on the start page and as the close-up (`src/ui/drop.ts`).
- The waiting page says how long it still takes, from the time it has taken so far (`src/ui/measure/left.ts`). Only after the networks have
  read the photo: before that the progress moves in leaps and the estimate went from 3 to 5 minutes.
- A jacket of the wardrobe takes the place of a coat of the photo (`src/studio/coat.ts` tells it from the distance of the cloth); before, the
  tails of the old coat hung out below it. A T-shirt, and jeans when needed, go below. Shirts and dresses of the photo stay below a jacket.
- A pose made by hand comes back as it was saved. The reader of projects dropped the place of the hips (`src/project/check.ts`), so every
  own pose was a crouch after opening the project again. Projects saved before hold the value and open correctly now.
- `ONLY=plain node tests/e2e/studio.mjs` pastes a photo now, and passes (10:38 UTC). It does not yet compare a pose made by hand
  before and after opening a project; `tests/project/project.test.ts` does.
- Trousers or tights that were cut out of the photo with the hem of the coat in them give way to jeans when the coat comes off
  (`tornByCoat` in `src/studio/coat.ts`, `mend` in `src/ui/studio/garments.ts`). Without the coat they stood around the knees as a torn ring.
- The Body tab says that a coat or jacket hides the figure and the measurements are an estimate. The fit reads coats as body: 602 comes out
  with a waist of 93 to 96 cm and weight 77 to 79 of 100, far too much. That is for `src/fit` or `src/photo`, not for here.
- Folded arms of the photo left their black shade on the jacket for as long as a clip played, on every device that is not fast
  (`src/studio/freshShade.ts` asks for the shade again). Better in `src/render/Shade.ts` itself, which is not mine.
- The credits show the full licence texts (THIRD_PARTY.md, loaded on request). The licences ask for them to travel with the site, and they
  did not. A build needs THIRD_PARTY.md beside package.json; without it the button is left out.
- With other hair or none, no line is left at the hairline of the photo (`src/render/SkinMaterial.ts`, seen with 602 and 703).

Round nine (Dec 25, evening). In the middle of: checking hats over full hair, then the last walk of tests/e2e/studio.mjs.

- Work in a worker that cannot start or breaks is refused instead of never answered (`src/core/rpc.ts`), so hair and shade never wait forever.
- Fit, fabric and pattern are offered only for photo pieces made of cloth, not for glasses, watches, bracelets and gloves. The cards of
  watches and gloves show the wrist and the hands in the photo (`partOf` in `src/studio/photoParts.ts`).
- The text for the note `shoes-guessed` is written in the Body tab; `ScanNote` and `src/project/scan.ts` (NOTES) need the id once the scan gives it.
- The questions page: all skin tones in one row, no jump when the sentence below changes; looked at with 1440, 768 and 375 px, light, dark, keyboard.
- `ONLY=plain node tests/e2e/studio.mjs` passes against the build of 16:18 UTC, with dropped files and "Undo all changes here" (19 minutes on the busy machine).
- The Body tab names the clothes that did not come from the photo (`lent` in `src/ui/studio/garments.ts`).
- Pictures wait until clothes and hair are on (`complete` in `src/studio/session.ts`). The list of projects had shown a person in the base layer.
- Walked with 607 in the built app: every tab, a walk, a dance, three hand movements, a dress, blazer and beanie, picture, GLB (read back with a
  reader of its own: skeleton, weights, 52 expressions, clothes, hair), saved, page loaded again, opened again.
- Photo 607 from choosing it to the stage in the built app: 8 minutes with a load of 15 on four cores, about 5 minutes of processor time.
- Hats of the wardrobe press full hair flat (`src/studio/hats.ts`); hair itself knows nothing of hats.
- The curtain waits up to 100 s for clothes and hair, so that nobody is seen in the base layer.
- No tape is drawn along a leg or an arm outside the photo.
- High heels (`stanceOf`) are wired into the studio and the test page.

Repaired after the walk of a tester on Dec 25 (round eight):

- Legs that the photo does not show stand upright on the floor (`src/studio/standing.ts`): chest, head and arms stay as in the photo, the hips
  come upright, the feet lie flat below. Only when neither knee is inside the photo. Comparing still shows the pose of the scan unchanged, and
  the camera of the photo goes along with the chest (`session.raised`).
- A note in Body tells when no shoes came out of the photo (`barefoot` in `src/ui/studio/garments.ts`).
- Files can be dropped anywhere (`src/ui/drop.ts`): on the questions page a face lands in the close-up, a file on the picture is another photo;
  a .3dyou file opens on the start page and in the studio.
- A project without a photo keeps what "Undo all changes here" leads back to (`Project.home`). Older projects begin where they were opened.
- Body and Face each take back only the sliders on their own tab (`src/studio/features.ts`).
- An avatar is written first and its small picture is added afterwards (`Saver.illustrate`).
- Hair from meshes that was removed comes back with undo (`useRemovedHair`). Fabric is offered for cloth only, not for glasses, watches or shoes.
- The curtain opens after 25 s at the latest even when the worker for the shade never answers.

- The build has no file above 21 MB. The runtime for graphics processors (29 MB) is served in two halves and put
  together by a small module that `vite.config.ts` writes. The library's own files stay as they are. Checked in the
  browser with helper threads.

- Movements in a GLB stand in high heels, as on the stage (`stance` goes from the session to `src/export/motion.ts`).
- An avatar from a photo is saved in this browser by itself as soon as it is on the stage, unless that is switched off.
- Closing the page during measuring, or with unsaved work, makes the browser ask first.
- Two tabs with the same project: the later one is saved as a project of its own instead of erasing the other.

- The start page says at once when a browser cannot draw in 3D, before anybody waits for a photo.
- The waiting page says that it can take minutes and goes on in the background.

- Outlines of fields and the credits link have enough contrast in light and dark.
- The small picture that saving makes stops the page for seconds without a graphics card, so it is made rarely there.
- `tests/e2e/studio.mjs` waits for each picture to be drawn, which makes it many times faster on a busy machine.
- Without 3D graphics the curtain opens on the explanation and a way back. It stayed closed before.
- A face close to the camera that the reader finds twice is asked about once.
- A picture that was slow to make is not made again for every saving.

- The height that was typed goes along when another photo is chosen because the first one did not work.
- Opening another project from the studio saves the open avatar first, or says that it is not saved.
- "As it is" under Finish is the avatar as it came from the photo, and is marked as chosen at the start.
- Pictures are never taken in the middle of a blink.
- Seen with a real scan: every look, make-up, skin, eye and light control changes the picture, and undo works.
- The built app walked with a real photo (161): start, questions, waiting, finished avatar in 6 minutes on a busy machine without a graphics card. No crash, no request to another address.
- All nine export formats made from a dressed avatar (jacket, sunglasses) and read back with other programs: skeleton, weights, 52 expressions, 5 movements, textures, glasses and hair are in the GLB; the STL is closed and 18 cm tall.

- Pressed and seen in the built app: garments of every shelf but the jackets, colour, fabric, pattern, fit and length of a T-shirt, hair, beard and brow cards, hair tapes, clips. All react and undo.
- A HEIC file, a text file named .jpg, a tiny person and an empty wall end with a clear sentence and another try.
- The heading of the start page touches nothing at any window from 320 to 1920 px wide.
- `tests/e2e/studio.mjs` passes against the build of 19:35 UTC without a photo, up to opening a saved avatar without a network. Its part with a photo did not run again; the same way was walked by hand.

- A reopened photo project keeps the hat of the wardrobe that stood in for the hat of the photo (`Scan.spare`), and the teeth keep their colour (`shade.enamel` was not read back).
- A photo that ends at the chest or the hips: the first picture shows the avatar as far down as the photo does, from where the
  photographer stood (`session.welcome`, `portraitView`). "Whole figure" uses the ordinary lens there, because from one metre away a whole figure has a
  huge head and tiny feet. Comparing fits what the photo shows, not the legs that it does not show (`src/studio/framing.ts`).
- A hand movement is seen on the hand that was chosen (`session.showHand`). The stage's own shot "hands" shows the left hand whenever the two are far apart, so with "Right" chosen nothing seemed to happen.
- The line of the comparison starts on the face.
- Undoing further back than the start of posing ends the posing.

## Not looked at in the last round

- A photo from behind and leaving in the middle of the reading, in the built app with a real photo.
- Widths, dark colours and keyboard were gone through on an earlier build of the same day, not on the last one.

## To know

- When many people work on this machine its 16 GB run out and the kernel ends the largest browser: "Target crashed" in a test is then
  not a fault of the app (`dmesg | grep Killed` tells). Try again when `MemAvailable` is above 4 GB, with one browser at a time.
- `ONLY=photo node tests/e2e/studio.mjs dist photo.jpg` walks only the way from a photo, which saves many minutes.
- Never build inside the checkout: copy it, link `node_modules` and `public`, build there.
- `public/` is only linked, so a change in `public/` is seen at the next build.
