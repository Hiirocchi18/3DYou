# 3DYou design direction

## The idea: a photo booth that opens into a fitting room

You bring one photo. The curtain closes while the app measures you. It opens on a 3D you,
standing in a bright fitting room where everything can be altered. Every feature has a
natural place in that room, so the metaphor carries function rather than decoration:

| Feature | Object in the room |
| --- | --- |
| Upload | A swing tag hanging on the closed curtain |
| Processing | The photo is measured: landmarks, outlines and tape marks draw on it |
| Reveal | The curtain opens on the finished avatar (the one big animated moment) |
| Body and face sliders | Measuring tape: yellow track, printed ticks, a dark needle |
| Wardrobe | Garments hang on a rail; details are printed on their swing tags |
| Motion | A transport bar under the stage |
| Scene | Wall colour and lamps |

Keep the room quiet. The avatar is the picture; the interface stays white, flat and legible.

## Colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--curtain` | `#e5432d` | `#c93a26` | Curtain, primary action, destructive emphasis is NOT this colour |
| `--curtain-deep` | `#b92e1d` | `#8f2417` | Curtain folds, pressed primary |
| `--wall` | `#c9dff2` | `#17222d` | Default backdrop, page ground |
| `--tape` | `#ffd533` | `#ffd533` | Slider tape, selection ring, active tab |
| `--ink` | `#16130f` | `#f6f3ee` | Text, icons, needle |
| `--ink-2` | `#5a544c` | `#b9b2a8` | Secondary text (4.5:1 or better on paper) |
| `--paper` | `#ffffff` | `#211e1a` | Panels, tags |
| `--paper-2` | `#f3f5f7` | `#2b2722` | Wells, thumbnails, inputs |
| `--line` | `#d8dde2` | `#3b362f` | Hairlines |
| `--ok` / `--warn` | `#1d7a4c` / `#9a4d00` | `#69c999` / `#ffb45e` | Status, always with words or an icon |

Red and yellow are never used side by side as large fields. On the start screen the curtain
dominates; in the studio the wall dominates, and yellow appears only on tapes and selection.
Text on the curtain is white at 20 px and larger, or sits on a white tag.

## Type

- **Anybody Variable** (OFL) for the wordmark, tab names, section titles and large numerals. Its
  width axis is the brand: the wordmark sits at `wdth 150, wght 850`, and the Body tab title
  stretches and narrows with the build slider. Never below 15 px.
- **Instrument Sans Variable** (OFL) for everything else. 14 px labels, 15 px body, 13 px minimum.
- Numerals in sliders and measurements use `font-variant-numeric: tabular-nums`.
- Sentence case everywhere. No tracked capitals, no monospace eyebrows.

## Shape

- Panels: 14 px radius, no border, one soft shadow (`0 10px 30px rgb(22 19 15 / .14)`).
- Swing tag: a rectangle with two clipped upper corners and a punched hole with a string. Only the
  upload card, garment details and dialogs are tags.
- Buttons: 10 px radius, 40 px high (44 px on touch). One primary per view.
- Selection: a 3 px tape-yellow ring with a 1 px ink outline, so it reads on any thumbnail.

## The tape slider

A native `<input type="range">` in a label. The track is a 14 px yellow tape with ticks every
2.5 % and longer ones every 12.5 %; the thumb is a 4 px ink needle in a 24 px (44 px touch) hit
area. Two-sided sliders start at the centre and show a small notch there. The value is an editable
number at the right with its unit. Double click or the small reset button returns to the photo's
value (marked on the tape by a hollow triangle), not to zero.

## Layout

Desktop (from 1000 px): a 76 px tab rail on the left, a 348 px panel beside it, the stage fills the
rest, the transport bar sits at the bottom of the stage. The top bar is transparent over the stage:
wordmark, avatar name, undo, redo, photo comparison, snapshot, export.

Phone and narrow panes: the stage is the upper 50 % of the screen, tabs become a horizontal row
that scrolls, and the panel is a sheet beneath them that scrolls on its own. Nothing is hidden on
phones; it is only stacked. No page ever scrolls sideways.

Tabs: **Body · Face · Hair · Outfit · Finish · Move · Scene**. Export is an action, not a tab.

## Start screen

The closed curtain fills the screen. A single white swing tag hangs in the middle with the drop
area, drawn as a photo frame that contains a simple standing figure (feet visible, arms slightly
away from the body). Heading: "Turn a photo into a 3D you". One line below states what happens
and where: "Built in your browser. The photo stays on this device." Then height, starting body,
and the button "Choose a photo". Optional extra photos (face close-up, back) are quiet slots under
the main one. Secondary routes: "Start without a photo", "Open a project", "Try an example".

## Motion

One orchestrated moment: the curtain opening (900 ms, slight overshoot in the folds). Everything
else is at most 160 ms. With `prefers-reduced-motion` the curtain cross-fades and the avatar
starts in a still pose.

## Words

Plain verbs, sentence case, specific nouns. A button says what happens: "Save project", then the
message "Project saved". Errors say what went wrong and what to do: "I could not find a person in
this photo. Use one where your whole body is visible." Warnings are honest about guesses: "Your
feet are outside the photo, so your legs are an estimate." No exclamation marks, no marketing.

## Accessibility

Every control works from the keyboard with a visible focus ring (3 px ink with a 2 px paper gap).
The stage has a text alternative that states what is shown and what plays. Contrast is 4.5:1 for
text and 3:1 for controls. Colour swatches carry names. Touch targets are at least 44 px.

## Dignity

The avatar is a person, usually the user. It is never shown nude: a plain base layer is part of
the body and cannot be removed. Labels describe shape ("Waist", "Build"), never judge it. No
"ideal", "perfect", "fix" or "flaw". The app never states a guess about someone's gender, age or
ethnicity; it asks for a starting body and lets the sliders do the rest.
