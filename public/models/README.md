# Networks used to read the photo

All files are served from this site and run on the visitor's device. Checksums are SHA-256.

| File | What it does | Source | Licence |
| --- | --- | --- | --- |
| `pose.0`, `pose.1` | 33 body landmarks | MediaPipe Pose Landmarker (heavy, float16, v1) | Apache-2.0 |
| `face.task` | 478 face landmarks and 52 face units | MediaPipe Face Landmarker (float16, v1) | Apache-2.0 |
| `hand.task` | 21 landmarks per hand | MediaPipe Hand Landmarker (float16, v1) | Apache-2.0 |
| `classes.tflite` | hair, skin, clothes, other | MediaPipe Selfie Multiclass 256x256 (float32, v1) | Apache-2.0 |
| `matte.onnx` | soft outline of the person | MODNet (`Xenova/modnet`), weights stored as 8-bit | Apache-2.0 |
| `normals.0` to `normals.3` | surface direction at every pixel | Microsoft DAViD, surface normals ViT-B/16, weights stored as 4-bit and 8-bit | MIT |

The four `normals` files are one ONNX file cut into parts of 20 MiB, because many static hosts refuse
larger files; `pose.0` and `pose.1` are the parts of `pose_landmarker_heavy.task`. `tools/compress-models.py`
rebuilds `matte.onnx` and the `normals` files from the originals.

```
c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0  classes.tflite
64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff  face.task
fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1  hand.task
c77890fb3bf5727b4e14ce85ead9511ab4eb5f60beb7cbe5c3c35f711e83b853  matte.onnx
14662a975120f150c386c0456cbdb85a55e8618c02d9cfaf4ecf4a23f4189b0b  normals.0
67ac98e6c7d82000beaf803687b5d73ba69cdf45abab043a8e683c0d374cc203  normals.1
0cbd4b42344d7cdeef47f4805dc87b6e3742bfd48254357bd4c1843f85ef6a76  normals.2
9b8eb75d73012704b04eeac0bedecf63348c121e68e869e7e4bea4398143e2d1  normals.3
7afcf06199efef95b48c8d5aa607390813fa75a9c0bfb3d6c60ce6784d160885  pose.0
251c69a9d50af4652b0c79fe666aa136159f452f463de20f1108c3a11dca3b5c  pose.1
```
