# Lab

Rough tools for judging scans of real photos, kept here so that the work can go on on another machine. They are not part
of the app, are not linted, and may go once the app is finished. They expect a working folder `S` (see the first lines
of each script) with this layout; change the path to your own:

```
photos/real/<key>_<name>.jpg   test photos of adults, CC0 (names in photos.txt; not in the repository)
readings/<key>.pack            what the networks said, written by read.cjs
lab/raw/<key>.bin              the photo as raw pixels: width, height (uint32), then RGBA
lab/                           the .ts and .sh files of this folder; results land here as <name>_<key>.pack and .bin
build/scan/                    the files of pictures/; pictures land here
```

| What | How |
| --- | --- |
| Freeze a copy of the code and serve it | `snap.sh lead 5188` |
| Read photos with the networks | `PORT=5188 OUT=readings node read.cjs 183 000` |
| Whole scan of a person | `ROOT=$S/snap/lead NAME=pr ./run.sh t40.ts 183` (`FRESH=1` repeats the body fit) |
| Only the skin again | `BASE=pr FIT=pr_ NAME=ps ./run.sh skinonly.ts 183` |
| Skin without a browser, in seconds: photo, in its light, own colours from four sides | `./run.sh skinview.ts out pr:183 ps:183 ps:183@handl` |
| Photo, avatar in the photo's light, avatar in studio light | `PORT=5188 pictures/bodies.sh out pr 183`, `pictures/faces.sh out.jpg pr 183 058` |
| Everything about a person on one sheet, from the pictures of `gallery.cjs` | `seen.py g1 601` |
| Signs of stubble, of cloth that is too bright for the light, of the skin's depth, of garments | `./run.sh stub3.ts g1 161`, `whites.ts 606`, `skinraw.ts 606`, `coatwhy.ts g1 601` |
| Darkness of brows against the forehead, in the skin map and in pictures | `./run.sh marksof.ts 161`, `./run.sh ownbrow.ts g1_161`, `browval.py @g1 161` |
| Notes and garments of scans, own colours of garments | `./run.sh notes.ts g1_403`, `./run.sh shoetone.ts g1_174` |
| How high the hem of the photo's top and the waistband of trousers go; packs with another layer for tops | `./run.sh waist.ts g1_404`, `./run.sh layered.ts g1 y 404` |
| What the network says about a photo; hue of the irises; colours of skin, hair, brows and eyes | `./run.sh classes.ts 401`, `./run.sh hues.ts 703`, `./run.sh tonesof.ts g1_703` |
| Leather that the network took for skin | `./run.sh leathers.ts 701 125` (with a print in `src/photo/leather.ts` of the snapshot) |
| Skin in photo light and in the studio, in numbers | `skinshift.py g1` |
| A snapshot with only your own unfinished files | `snapmine.sh <name> <port> files…` |
| Own colours of the skin of many people at once | `./run.sh skinmap.ts g1_602 g1_183`, `skinmap.py out.jpg 0.76,0.37,0.985,0.66 6 g1_602 g1_183` |
| A part of the photo beside the same part of the avatar, with and without hair | `part.py <port> <pack> <key> x0,y0,x1,y1 photo,studio /hair out.jpg`, from gallery pictures `necks.py` and `facepart.py` |
| Any other view | `node pictures/run.cjs <pack> <prefix> '[{"shot":"face","light":"studio"}]'` |
| Pose of a photo in several crops | `poses/run.cjs`, `poses/arms.cjs`, `poses/draw.py` |
| Where the wall behind somebody shines through at their edge | `./run.sh fringes.ts 017 145` |
| Garments with their layers, triangles, colours and bones | `./run.sh ringof.ts g1_062` |
| What the garment finder decides and why, from a copy of the code with prints | `probe.py`, then `ROOT=… TAG=401 ./run.sh coatwhy.ts g1 401` |
| The whole test suite and eslint in five parts at once | `alltests.sh`, logs `test_<part>.log` |
