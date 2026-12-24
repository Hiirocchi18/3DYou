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

## In the middle of

- Walking through the built app: every control, every width, keyboard, bad photos, export files.

## To know

- Never build inside the checkout: copy it, link `node_modules` and `public`, build there.
- `public/` is only linked, so a change in `public/` is seen at the next build.
