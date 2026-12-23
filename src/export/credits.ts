/** Everything 3DYou is built on, for the credits page. Full licence texts are in THIRD_PARTY.md. */

export interface Credit {
  name: string
  by: string
  license: string
  url: string
  use: string
  /** The same as `use` and `license`, under the names the credits page reads. */
  what: string
  licence: string
}

const credit = (name: string, by: string, license: string, url: string, use: string): Credit => ({ name, by, license, url, use, what: use, licence: license })

export const CREDITS: Credit[] = [
  // projects whose code is part of the app
  credit('humanoit', 'Avetis Zakharyan and Humanoit contributors, 2026', 'MIT', 'https://github.com/azakhary/humanoit', 'Builders of clothes and hair, run on your own body.'),
  credit('charbaby', 'charbaby contributors, 2026', 'MIT', 'https://github.com/directed-games/charbaby', 'Shaders for skin, tears, teeth and gums.'),
  credit('mesh-2-hair', 'VibeGameEngine, 2026', 'MIT', 'https://github.com/vibegameengine/mesh-2-hair', 'Turns hair meshes into strands.'),
  credit('handcraft', 'Kevin Ngo, 2026', 'MIT', 'https://github.com/kevintngo/handcraft', 'The 64 hand animations and their fit to other hands.'),
  credit('GroomLab', 'Nick Rutlinh, 2026', 'Apache-2.0', 'https://getgroomlab.com', 'Curl mathematics that came with humanoit.'),
  // data
  credit('MakeHuman', 'Data Collection AB, Joel Palmius, Jonas Hauquier and the MakeHuman community', 'CC0 1.0', 'https://static.makehumancommunity.org', 'Base body and its shapes, skins, teeth, brows, hair and some of the clothes. Only the public domain data, none of the program code.'),
  credit('MakeHuman face units', 'Mika Suominen', 'CC0 1.0', 'https://static.makehumancommunity.org', 'The 52 movements of the face.'),
  credit('Mesh2Motion', 'Mesh2Motion contributors', 'CC0 1.0', 'https://github.com/mesh2motion/mesh2motion-app', 'Body movements and poses.'),
  credit('MediaPipe', 'The MediaPipe Authors, Google', 'Apache-2.0', 'https://github.com/google-ai-edge/mediapipe', 'Finds body, face, hands and hair in the photo.'),
  credit('MODNet', 'Zhanghan Ke and others', 'Apache-2.0', 'https://github.com/ZHKKKe/MODNet', 'Cuts the figure out of the photo.'),
  credit('DAViD', 'Microsoft', 'MIT', 'https://github.com/microsoft/DAViD', 'Reads the direction of the surface at every pixel.'),
  // libraries
  credit('three.js', 'three.js authors, 2010 to 2026', 'MIT', 'https://github.com/mrdoob/three.js', 'Draws everything on the stage.'),
  credit('three-mesh-bvh', 'Garrett Johnson, 2018', 'MIT', 'https://github.com/gkjohnson/three-mesh-bvh', 'Fast distances to a mesh.'),
  credit('ONNX Runtime Web', 'Microsoft Corporation', 'MIT', 'https://github.com/microsoft/onnxruntime', 'Runs networks in the browser.'),
  credit('React', 'Meta Platforms, Inc. and affiliates', 'MIT', 'https://github.com/react/react', 'The interface.'),
  credit('Zustand', 'Paul Henschel, 2019', 'MIT', 'https://github.com/pmndrs/zustand', 'Keeps the state of the studio.'),
  credit('fflate', 'Arjun Barrett', 'MIT', 'https://github.com/101arrowz/fflate', 'Compresses project files and exports.'),
  credit('Lucide', 'Lucide Icons and Contributors', 'ISC', 'https://github.com/lucide-icons/lucide', 'Icons.'),
  credit('Anybody', 'The Anybody Project Authors, 2020', 'OFL-1.1', 'https://github.com/Etcetera-Type-Co/Anybody', 'Typeface of the headings.'),
  credit('Instrument Sans', 'The Instrument Sans Project Authors, 2022', 'OFL-1.1', 'https://github.com/Instrument/instrument-sans', 'Typeface of the text.'),
]
