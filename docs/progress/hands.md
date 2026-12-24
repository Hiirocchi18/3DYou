# Hands and arms

**Works:** hands that the photo hides in a pocket or under the other arm are found and put there (`src/fit/tuck.ts`): `isTucked` asks the
classes of the photo at the places of the fingers, `tuckHand` bends the arm until every part of the hand lies in front of the body where
the photo shows skin and below its surface where it shows cloth. Crossed arms rest on each other (`CROSSED` in `src/fit/body.ts`).

Hands that are seen lie where the photo shows them: `settleHand` moves the whole arm until all 21 marks fit (before, only the wrist of the
body fit counted, which was 2 to 10 cm off), with fingers drawn beside the hand moved onto its skin (`onSkin`). Looked at on all twelve from
close by, as bare meshes.

**In the middle of:** looking at 017, 000 and 145 in finished avatars, then fingers of all twelve.

**Left:** the same in finished avatars, the step in the upper arm of 174.

**Good to know**

- A photo hardly tells whether an elbow is in front of the shoulder or behind it. `armsThrough` tries both; the pocket decides.
- `fitBody` sets the fingers of hidden hands itself, `fitHands` leaves fingers alone that are not at rest.
- The hand network makes up fingers that it cannot see, and puts them where the cloth is.
- Dec 24, 14:05 UTC, by the lead: `settleHand` moved bare arms up to 3 cm off the outline that the body fit had matched to within 5 mm (174,
  183), and the skin was then pulled back into fins. Now the elbow and the line of a bare forearm hold their place (`held`, `aside`), an arm
  in a sleeve stays within the outline of the person (`sleeve`), the hand may tilt more instead, and both ways of pointing in depth are
  tried (`OTHER_WAY`). The middle of the arms follows twist bones, which counted as trunk before (`boneAt`). Measured: 174 26 to 5 mm at the
  left forearm, the marks of the hands as close as before. `tools/lab/{bodyonly,settleonly,armfit,handshow}.ts` repeat it.
