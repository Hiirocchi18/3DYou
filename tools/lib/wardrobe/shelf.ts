/** Command line for the shelf pictures: npx tsx --tsconfig tsconfig.test.json tools/lib/wardrobe/shelf.ts <dev server> [garment ids] */
import { shootThumbs } from './thumbs'

const [server, ...only] = process.argv.slice(2)
if (!server?.startsWith('http://localhost')) throw new Error('Name the running dev server, for example http://localhost:5183')
await shootThumbs(server, 'public/assets/wardrobe/thumbs', only)
