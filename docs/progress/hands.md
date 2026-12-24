# Hands and arms

**Works:** hands that the photo hides in a pocket or under the other arm are found and put there (`src/fit/tuck.ts`): `isTucked` asks the
classes of the photo at the places of the fingers, `tuckHand` bends the arm until every part of the hand lies in front of the body where
the photo shows skin and below its surface where it shows cloth. Crossed arms rest on each other (`CROSSED` in `src/fit/body.ts`).

**In the middle of:** looking at 017, 000 and 145 in finished avatars, then fingers of all twelve.

**Left:** fingers in the pose of the photo, hands that hold something, the step in the upper arm of 174.

**Good to know**

- A photo hardly tells whether an elbow is in front of the shoulder or behind it. `armsThrough` tries both; the pocket decides.
- `fitBody` sets the fingers of hidden hands itself, `fitHands` leaves fingers alone that are not at rest.
- The hand network makes up fingers that it cannot see, and puts them where the cloth is.
