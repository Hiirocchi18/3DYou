# The app around the avatar

Start page, measuring, studio, dialogs, saving, export, and the build.

## Works now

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
