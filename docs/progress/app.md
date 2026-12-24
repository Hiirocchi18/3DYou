# The app around the avatar

Start page, measuring, studio, dialogs, saving, export, and the build.

## Works now

- The build has no file above 21 MB. The runtime for graphics processors (29 MB) is served in two halves and put
  together by a small module that `vite.config.ts` writes. The library's own files stay as they are. Checked in the
  browser with helper threads.

## In the middle of

- Walking through the built app: every control, every width, keyboard, bad photos, export files.

## To know

- Never build inside the checkout: copy it, link `node_modules` and `public`, build there.
- `public/` is only linked, so a change in `public/` is seen at the next build.
