/**
 * The clips the app offers, in the order people see them, with plain labels. Left out of the 250 human clips of
 * Mesh2Motion: weapons, injuries and deaths, zombies, insults, versions with root movement, half
 * turns that end with the back to the viewer, and near duplicates.
 */
export const GROUPS = ['Standing', 'Gestures', 'Walking', 'Running', 'Dance', 'Sport', 'Everyday', 'Sitting', 'Play'] as const
export type Group = (typeof GROUPS)[number]

export interface Entry {
  id: string
  label: string
  group: Group
  /** Share of the life layer (sway, small movements) the clip leaves room for, 0 to 1. */
  still?: number
  /** How far eyes and head may follow the viewer, 0 to 1. */
  look?: number
  eyes?: 'closed'
  /** Plays once although its ends nearly meet. */
  once?: boolean
  /** Seconds left out at the start. */
  from?: number
  /** Share of the clip shown in still thumbnails. */
  poster?: number
}

type Row = [file: string, id: string, label: string, extra?: Partial<Entry>]

const rows: Record<Group, Row[]> = {
  Standing: [
    ['idle-subtle', 'stand-calm', 'Standing calmly'],
    ['idle-a', 'stand-ready', 'Standing, ready'],
    ['idle-listening', 'listen', 'Listening, hand on hip'],
    ['idle-foldarms', 'arms-folded', 'Arms folded'],
    ['idle-shakeoff', 'shake-off', 'Shaking it off'],
    ['idle-rail', 'lean-rail', 'Leaning on a railing'],
    ['idle-rail-call', 'lean-rail-call', 'Calling from a railing'],
    ['idle-lantern', 'hold-lantern', 'Holding up a lantern'],
    ['idle-torch', 'hold-torch', 'Holding a torch'],
    ['shiver', 'shiver', 'Shivering'],
    ['crouch-idle', 'crouch', 'Crouching'],
    ['golf-idle', 'golf-wait', 'Waiting to tee off'],
  ],
  Gestures: [
    ['greeting', 'wave', 'Waving hello'],
    ['idle-talking', 'talk', 'Explaining something'],
    ['idle-talkingphone', 'phone', 'On the phone'],
    ['yes', 'yes', 'Thumbs up'],
    ['head-nod', 'nod', 'Nodding'],
    ['reject', 'no-thanks', 'No, thank you'],
    ['confused', 'puzzled', 'Puzzled'],
    ['clapping', 'clap', 'Applauding'],
    ['cheer-one-arms', 'cheer', 'Cheering'],
    ['cheer-two-arms', 'cheer-both', 'Cheering with both arms'],
    ['help-one-arm', 'over-here', 'Over here!'],
    ['help-two-arms', 'over-here-both', 'Over here, both arms'],
    ['salute', 'salute', 'Salute'],
    ['singing', 'sing', 'Singing'],
    ['victory', 'victory-jump', 'Jump for joy'],
    ['victory-fist-pump', 'fist-pump', 'Fist pump'],
    ['angry', 'fed-up', 'Fed up'],
    ['interact', 'reach-out', 'Reaching out'],
  ],
  Walking: [
    ['walk-relaxed', 'walk-relaxed', 'Relaxed walk'],
    ['walk', 'walk', 'Walk'],
    ['walk-happy', 'walk-happy', 'Happy walk'],
    ['walk-formal', 'walk-formal', 'Formal walk'],
    ['walk-female', 'walk-sway', 'Swaying walk'],
    ['walk-large', 'walk-wide', 'Wide walk'],
    ['walk-cautious', 'walk-careful', 'Careful walk'],
    ['walk-stealth', 'sneak', 'Sneaking'],
    ['walk-backwards', 'walk-back', 'Walking backwards'],
    ['texting-walk', 'walk-phone', 'Walking with a phone'],
    ['walk-carry', 'walk-carry', 'Carrying a box'],
    ['walk-injured', 'walk-limp', 'Limping'],
    ['tightrope-walk', 'tightrope', 'Tightrope walk'],
    ['crouch-walk', 'walk-crouched', 'Crouched walk'],
    ['strafe-left', 'side-left', 'Side step left'],
    ['strafe-right', 'side-right', 'Side step right'],
  ],
  Running: [
    ['jog', 'jog', 'Jogging'],
    ['run-female', 'run-light', 'Light run'],
    ['sprint', 'sprint', 'Sprint'],
    ['run-stealth', 'run-low', 'Low run'],
    ['run-anime', 'run-arms-back', 'Arms-back run'],
    ['jump-running', 'run-jump', 'Running jump'],
  ],
  Dance: [
    ['dance-simple', 'dance-step', 'Easy step'],
    ['dance-body-roll', 'dance-roll', 'Body roll'],
    ['dance-charleston', 'charleston', 'Charleston'],
    ['dance-arm-pump', 'dance-pump', 'Arm pump'],
    ['dance-reach-hip', 'dance-reach', 'Reach and sway'],
    ['moonwalk', 'moonwalk', 'Moonwalk'],
    ['dab', 'dab', 'Dab'],
  ],
  Sport: [
    ['jumping-jacks', 'jumping-jacks', 'Jumping jacks'],
    ['pushup', 'push-ups', 'Push-ups'],
    ['burpee', 'burpees', 'Burpees'],
    ['jump-2', 'jump', 'Jump'],
    ['jump-land', 'jump-land', 'Landing'],
    ['backflip', 'backflip', 'Backflip'],
    ['roll', 'roll', 'Forward roll'],
    ['tumbling', 'somersaults', 'Somersaults in the air'],
    ['golf-drive', 'golf-swing', 'Golf swing'],
    ['throw-ball', 'throw-ball', 'Throwing a ball'],
    ['overhandthrow', 'throw-overhand', 'Overhand throw'],
    ['fishing-cast', 'fishing-cast', 'Casting a line'],
    ['fishing-reel', 'fishing-reel', 'Reeling in'],
    ['fishing-catch', 'fishing-catch', 'A bite!'],
    ['fighting-idle', 'boxing-guard', 'Boxing stance'],
    ['fighting-left-jab', 'boxing-left', 'Left jab'],
    ['fighting-right-jab', 'boxing-right', 'Right jab'],
    ['punch-cross', 'boxing-cross', 'Cross'],
    ['kick-front', 'kick-front', 'Front kick'],
    ['kick-side', 'kick-side', 'Side kick'],
    ['kick-roundhouse', 'kick-round', 'Roundhouse kick'],
    ['kick-spin', 'kick-spin', 'Spinning kick'],
    ['dodge-back', 'dodge-back', 'Leaning back'],
    ['dodge-left', 'dodge-left', 'Dodge left'],
    ['dodge-right', 'dodge-right', 'Dodge right'],
    ['swim-fwd', 'swim', 'Swimming'],
    ['swim-2', 'swim-crawl', 'Front crawl'],
    ['swim-idle', 'tread-water', 'Treading water'],
    ['climb-wall', 'climb-wall', 'Climbing a wall'],
    ['climb-ladder', 'climb-ladder', 'Climbing a ladder'],
    ['rope-pull', 'rope-pull', 'Tug of war'],
    ['mount-idle', 'riding', 'In the saddle'],
  ],
  Everyday: [
    ['consume', 'drink', 'Taking a sip'],
    ['guitar-playing', 'guitar', 'Playing the guitar'],
    ['drumming', 'drums', 'Playing the drums'],
    ['knock', 'knock', 'Knocking on a door'],
    ['open-door', 'open-door', 'Opening a door'],
    ['chest-open', 'open-box', 'Opening a box'],
    ['pickup-table', 'take-from-table', 'Taking something from a table'],
    ['pick-up', 'pick-up', 'Picking something up'],
    ['push', 'push', 'Pushing something heavy'],
    ['fixing-kneeling', 'repair', 'Repairing something'],
    ['hammering', 'hammer', 'Hammering'],
    ['chop-wood', 'chop-wood', 'Chopping wood'],
    ['shovel-dig', 'dig', 'Digging'],
    ['farm-watering', 'water-plants', 'Watering plants'],
    ['farm-plantseed', 'plant-seeds', 'Planting seeds'],
    ['farm-harvest', 'harvest', 'Picking vegetables'],
    ['mining', 'pickaxe', 'Swinging a pickaxe'],
    ['driving', 'drive', 'Driving'],
  ],
  Sitting: [
    ['sitting-idle', 'sit', 'Sitting on a chair'],
    ['sitting-talking', 'sit-talk', 'Talking on a chair'],
    ['sitting-writing', 'sit-write', 'Writing at a desk'],
    ['sitting-enter', 'sit-down', 'Sitting down'],
    ['sitting-exit', 'stand-up', 'Standing up'],
    ['sit-ground-idle', 'sit-floor', 'Sitting on the floor'],
    ['meditate', 'meditate', 'Meditating'],
    ['kneel', 'kneel', 'Kneeling down'],
    ['pray', 'kneel-quiet', 'Quiet moment'],
    ['tired-kneeling', 'catch-breath', 'Catching breath'],
    ['sleeping', 'sleep', 'Sleeping'],
    ['crawl', 'crawl', 'Crawling'],
  ],
  Play: [
    ['levitate-idle', 'levitate', 'Floating'],
    ['flying-forward', 'fly', 'Flying'],
    ['flying-forward-super', 'fly-fist', 'Flying, fist first'],
    ['glide', 'glide', 'Gliding'],
    ['freefall', 'freefall', 'Free fall'],
    ['power-up', 'power-up', 'Powering up'],
    ['spell-simple-idle', 'spell-hold', 'Ready to cast'],
    ['spell-simple-shoot', 'spell-cast', 'Casting a spell'],
    ['land-three-point', 'hero-landing', 'Hero landing', { from: 0.375, poster: 0.75 }],
    ['wall-run', 'wall-run', 'Wall run'],
    ['slide', 'slide', 'Sliding'],
    ['rope-swing', 'rope-swing', 'Swinging on a rope'],
    ['dizzy', 'dizzy', 'Dizzy'],
  ],
}

const LIFE: Record<Group, { still: number; look: number }> = {
  Standing: { still: 0.7, look: 1 },
  Gestures: { still: 0.4, look: 0.7 },
  Walking: { still: 0.15, look: 0.5 },
  Running: { still: 0, look: 0.2 },
  Dance: { still: 0, look: 0.35 },
  Sport: { still: 0, look: 0 },
  Everyday: { still: 0.2, look: 0 },
  Sitting: { still: 0.5, look: 0.6 },
  Play: { still: 0.1, look: 0.2 },
}

const DETAILS: Partial<Record<string, Partial<Entry>>> = {
  sleep: { eyes: 'closed', look: 0, still: 0.3 },
  meditate: { eyes: 'closed', look: 0 },
  'kneel-quiet': { eyes: 'closed', look: 0 },
  'catch-breath': { look: 0 },
  crawl: { look: 0 },
  kneel: { look: 0 },
  sing: { look: 0 },
  'fist-pump': { look: 0.2 },
  'victory-jump': { look: 0 },
  phone: { look: 0.3 },
  'walk-phone': { look: 0 },
  'lean-rail': { look: 0.5 },
  tightrope: { look: 0 },
  'boxing-guard': { look: 0.5 },
  riding: { look: 0.8, still: 0.7 },
  drive: { look: 0.3 },
}

export const ENTRIES: (Entry & { file: string; still: number; look: number })[] = GROUPS.flatMap((group) =>
  rows[group].map(([file, id, label, extra]) => ({ file, id, label, group, ...LIFE[group], ...DETAILS[id], ...extra })),
)
