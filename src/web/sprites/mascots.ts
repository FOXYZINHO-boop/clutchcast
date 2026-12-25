import type {
  AgentMascotId,
  MascotDrawOptions,
  MascotEyeExpression,
  MascotMood,
  MascotPalette,
  MascotPose,
} from './types.js';

/**
 * 100% procedural pixel art palettes for the 6 ClutchCast AI agent mascots.
 * Zero external image assets — every frame is drawn directly on Canvas 2D with
 * crisp integer pixel scaling and imageSmoothingEnabled = false.
 */
export const MASCOT_PALETTES: Record<AgentMascotId, MascotPalette> = {
  claude: {
    id: 'claude',
    name: 'Claude',
    primary: '#D97757',
    highlight: '#EC9A7E',
    rimHighlight: '#FDC4AE',
    shadow: '#A34B31',
    deepShadow: '#732F1C',
    outline: '#1E0B06',
    accent: '#F5C29B',
    accentBright: '#FFF1E6',
    eye: '#18100E',
    cheek: '#F48A72',
    glow: '#D97757',
    floats: false,
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    primary: '#60A5FA',
    highlight: '#A78BFA',
    rimHighlight: '#E0E7FF',
    shadow: '#3B4CC0',
    deepShadow: '#262E88',
    outline: '#0C1029',
    accent: '#C4B5FD',
    accentBright: '#F8FAFC',
    eye: '#0F172A',
    cheek: '#93C5FD',
    glow: '#818CF8',
    floats: true,
  },
  codex: {
    id: 'codex',
    name: 'Codex',
    primary: '#334155',
    highlight: '#64748B',
    rimHighlight: '#CBD5E1',
    shadow: '#1E293B',
    deepShadow: '#0F172A',
    outline: '#060A14',
    accent: '#38BDF8',
    accentBright: '#E2E8F0',
    eye: '#38BDF8',
    cheek: '#0EA5E9',
    glow: '#38BDF8',
    floats: false,
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    primary: '#2563EB',
    highlight: '#60A5FA',
    rimHighlight: '#BFDBFE',
    shadow: '#1E3A8A',
    deepShadow: '#172554',
    outline: '#070F26',
    accent: '#EFF6FF',
    accentBright: '#FFFFFF',
    eye: '#0B1120',
    cheek: '#93C5FD',
    glow: '#3B82F6',
    floats: true,
  },
  muse: {
    id: 'muse',
    name: 'Muse',
    primary: '#C084FC',
    highlight: '#F472B6',
    rimHighlight: '#FBCFE8',
    shadow: '#7E22CE',
    deepShadow: '#581C87',
    outline: '#1B073D',
    accent: '#FBBF24',
    accentBright: '#FEF3C7',
    eye: '#1E1035',
    cheek: '#F9A8D4',
    glow: '#E879F9',
    floats: true,
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    primary: '#94A3B8',
    highlight: '#CBD5E1',
    rimHighlight: '#F1F5F9',
    shadow: '#475569',
    deepShadow: '#334155',
    outline: '#070C18',
    accent: '#34D399',
    accentBright: '#ECFDF5',
    eye: '#34D399',
    cheek: '#6EE7B7',
    glow: '#34D399',
    floats: false,
  },
  generic: {
    id: 'generic',
    name: 'Agent',
    primary: '#94A3B8',
    highlight: '#CBD5E1',
    rimHighlight: '#F1F5F9',
    shadow: '#475569',
    deepShadow: '#334155',
    outline: '#070C18',
    accent: '#34D399',
    accentBright: '#ECFDF5',
    eye: '#34D399',
    cheek: '#6EE7B7',
    glow: '#34D399',
    floats: false,
  },
};

export function getMascotPalette(mascotId: AgentMascotId): MascotPalette {
  return MASCOT_PALETTES[mascotId] ?? MASCOT_PALETTES.generic;
}

/**
 * Pixel legend for 16x16 grids:
 * '.' = transparent
 * 'O' = outline
 * 'P' = primary body
 * 'H' = highlight
 * 'S' = shadow
 * 'A' = accent (belly / visor / gold trim / mint screen)
 * 'W' = accentBright / crisp white core
 * 'C' = cheek blush
 * 'D' = dark visor/interior (#0F172A)
 */
interface MascotSpriteBlueprint {
  idle: [string[], string[]];
  walk: [string[], string[]];
  work: [string[], string[]];
  celebrate: [string[], string[]];
  defeat: string[];
  /** Left & right eye center coordinates in 16x16 grid space */
  eyes: { lx: number; rx: number; y: number; darkVisor?: boolean };
}

const CLAUDE_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPPPPPPPPOO.',
      '.OPPPPPPPPPPPPO.',
      '.OOPCPPPPPPCPOO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO.OO.OPO...',
      '...OSO....OSO...',
      '...OOO....OOO...',
      '................',
    ],
    [
      '................',
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '.OOPPPPPPPPPPOO.',
      '.OPPPPPPPPPPPPO.',
      '.OOPCPPPPPPCPOO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO.OO.OPO...',
      '...OSO....OSO...',
      '...OOO....OOO...',
      '................',
    ],
  ],
  walk: [
    [
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPPPPPPPPOO.',
      '.OPPPPPPPPPPPPO.',
      '..OPCPPPPPPCPO..',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '..OPO.....OPO...',
      '..OOO......OSO..',
      '...........OOO..',
      '................',
    ],
    [
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPPPPPPPPOO.',
      '.OPPPPPPPPPPPPO.',
      '..OPCPPPPPPCPO..',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO...OPO....',
      '..OSO....OOO....',
      '..OOO...........',
      '................',
    ],
  ],
  work: [
    [
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '.OOPPPPPPPPPPOO.',
      'OHOPPPPPPPPPPOHO',
      'OO.OPPPPPPPPO.OO',
      '...OPCPPPPCPO...',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO....OPO...',
      '...OSO....OSO...',
      '...OOO....OOO...',
      '................',
    ],
    [
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPPPPPPPPPPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPPPPPPPPOO.',
      'OHOPCPPPPPPCPOHO',
      'OO.OPPPPPPPPO.OO',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO....OPO...',
      '...OSO....OSO...',
      '...OOO....OOO...',
      '................',
    ],
  ],
  celebrate: [
    [
      '.OO..........OO.',
      'OHO.OOOOOOOO.OHO',
      'OPOOHHHHHHHHOOPO',
      '.OOHPPPPPPPPHOO.',
      '..OPPPPPPPPPPO..',
      '..OPPPPPPPPPPO..',
      '..OPCPPPPPPCPO..',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '...OPO....OPO...',
      '...OOO....OOO...',
      '................',
      '................',
      '................',
    ],
    [
      '..OO........OO..',
      '.OHOOOOOOOOOOHO.',
      '.OPOHHHHHHHHOPO.',
      '..OHPPPPPPPPHO..',
      '..OPPPPPPPPPPO..',
      '..OPPPPPPPPPPO..',
      '..OPCPPPPPPCPO..',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '..OSSSSSSSSSSO..',
      '...OOOOOOOOOO...',
      '..OPO......OPO..',
      '..OOO......OOO..',
      '................',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '....OOOOOOOO....',
    '...OHHHHHHHHO...',
    '..OHPPPPPPPPHO..',
    '..OPPPPPPPPPPO..',
    '.OOPCPPPPPPCPOO.',
    '.OPPPPPPPPPPPPO.',
    '..OSSSSSSSSSSO..',
    '..OSSSSSSSSSSO..',
    '.OOSOOOOOOOOSSO.',
    '.OOO........OOO.',
    '................',
  ],
  eyes: { lx: 5, rx: 10, y: 5 },
};

const ANTIGRAVITY_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '.......OO.......',
      '......OWWO......',
      '.....OHWWHO.....',
      '....OHPWWPHO....',
      '...OHPPWWPPHO...',
      '.OOHPPWWWWPPHOO.',
      'OWHPPPWWWWPPPHWO',
      'OWHPPPWWWWPPPHWO',
      '.OOSPPWWWWPPSOO.',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '......OWWO......',
      '.....OHWWHO.....',
      '....OHPWWPHO....',
      '...OHPPWWPPHO...',
      '..OHPPWWWWPPHO..',
      'OOHPPPWWWWPPPHOO',
      'OWHPPPWWWWPPPHWO',
      '..OSPPWWWWPPSO..',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
  ],
  walk: [
    [
      '........OO......',
      '.......OWWO.....',
      '......OHWWHO....',
      '.....OHPWWPHO...',
      '....OHPPWWPPHO..',
      '..OOHPPWWWWPPHOO',
      '.OWHPPPWWWWPPPHW',
      '.OOSPPPWWWWPPSOO',
      '...OSPPWWWWPSO..',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '......OWWO......',
      '.....OHWWHO.....',
      '....OHPWWPHO....',
      '...OHPPWWPPHO...',
      '.OOHPPWWWWPPHOO.',
      'OWHPPPWWWWPPPHWO',
      '.OOSPPWWWWPPSOO.',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
      '................',
    ],
  ],
  work: [
    [
      '.......OO.......',
      '......OWWO......',
      '.....OHWWHO.....',
      '..W.OHPWWPHO.W..',
      '...OHPPWWPPHO...',
      '.OOHPPWWWWPPHOO.',
      'OWHPPPWWWWPPPHWO',
      'OWHPPPWWWWPPPHWO',
      '.OOSPPWWWWPPSOO.',
      '...OSPPWWPPSO...',
      '..A.OSPWWPSO.A..',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '..A...OWWO...A..',
      '.....OHWWHO.....',
      '....OHPWWPHO....',
      '...OHPPWWPPHO...',
      'OOHPPPWWWWPPPHOO',
      'OWHPPPWWWWPPPHWO',
      'OOSPPPWWWWPPPSOO',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.....OSWWSO.....',
      '..W...OSSO...W..',
      '.......OO.......',
      '................',
      '................',
      '................',
    ],
  ],
  celebrate: [
    [
      '..W....OO....W..',
      '.A....OWWO....A.',
      '.....OHWWHO.....',
      '....OHPWWPHO....',
      '...OHPPWWPPHO...',
      'OOHPPPWWWWPPPHOO',
      'OWHPPPWWWWPPPHWO',
      'OWHPPPWWWWPPPHWO',
      'OOSPPPWWWWPPPSOO',
      '...OSPPWWPPSO...',
      '....OSPWWPSO....',
      '.W...OSWWSO...W.',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '..W...OWWO...W..',
      '.....OHWWHO.....',
      '.A..OHPWWPHO..A.',
      '...OHPPWWPPHO...',
      '.OOHPPWWWWPPHOO.',
      'OWHPPPWWWWPPPHWO',
      'OWHPPPWWWWPPPHWO',
      '.OOSPPWWWWPPSOO.',
      '...OSPPWWPPSO...',
      '.A..OSPWWPSO..A.',
      '.....OSWWSO.....',
      '......OSSO......',
      '.......OO.......',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '................',
    '.......OO.......',
    '......OWWO......',
    '.....OHWWHO.....',
    '...OOHPWWPHOO...',
    '..OHPPWWWWPPHO..',
    '.OHPPPWWWWPPPHO.',
    '..OOSPPWWPPSOO..',
    '....OSSWWSSO....',
    '.....OSSSSO.....',
    '......OOOO......',
    '................',
    '................',
  ],
  eyes: { lx: 6, rx: 9, y: 6 },
};

const CODEX_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '....AA....AA....',
      '......AAAA......',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPWAAWPPPOO.',
      '.OPPPSPPPPPSPPO.',
      '.OOSPPPPPPPPSOO.',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
    ],
    [
      '.....AAAAAA.....',
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPWAAWPPPOO.',
      '.OPPPSPPPPPSPPO.',
      '.OOSPPPPPPPPSOO.',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
    ],
  ],
  walk: [
    [
      '....AA....AA....',
      '......AAAA......',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPWAAWPPPOO.',
      '..OPPSPPPPPSPO..',
      '..OSSSSSSSSSSO..',
      '..OSSO....OSSO..',
      '..OOOO.....OOO..',
      '................',
      '................',
    ],
    [
      '.....AAAAAA.....',
      '................',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPWAAWPPPOO.',
      '..OPPSPPPPPSPO..',
      '..OSSSSSSSSSSO..',
      '...OSSO..OSSO...',
      '..OOO....OOOO...',
      '................',
      '................',
    ],
  ],
  work: [
    [
      '....AA.WW.AA....',
      '......AAAA......',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '.OOPDDDDDDDDPOO.',
      'OAOPPPPPPPPPPOAO',
      'OO.OPPWAAWPPO.OO',
      '...OPSPPPPSPO...',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
    [
      '.....AAAAAA.....',
      '.......WW.......',
      '....OOOOOOOO....',
      '...OHHHHHHHHO...',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '.OOPPPPPPPPPPOO.',
      'OAOPPPWAAWPPPOAO',
      'OO.OPSPPPPSPO.OO',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
  ],
  celebrate: [
    [
      '.OO..AAAAAA..OO.',
      'OAO..........OAO',
      'OPO.OOOOOOOO.OPO',
      '.OOHHHHHHHHHHOO.',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '..OPPPWAAWPPPO..',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
      '................',
    ],
    [
      '..OO.AA..AA.OO..',
      '.OAO...WW...OAO.',
      '.OPOOOOOOOOOOPO.',
      '..OHPPPPPPPPHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '..OPPPWAAWPPPO..',
      '...OSSSSSSSSO...',
      '..OSSO....OSSO..',
      '..OOOO....OOOO..',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '................',
    '....OOOOOOOO....',
    '...OHHHHHHHHO...',
    '..OHPPPPPPPPHO..',
    '..OPDDDDDDDDPO..',
    '..OPDDDDDDDDPO..',
    '..OPDDDDDDDDPO..',
    '.OOPPPPPPPPPPOO.',
    '.OPPPPSPPPSPPPO.',
    '..OSSSSSSSSSSO..',
    '.OOSOOOOOOOOSSO.',
    '.OOO........OOO.',
    '................',
  ],
  eyes: { lx: 5, rx: 10, y: 6, darkVisor: true },
};

const DEEPSEEK_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '.......A........',
      '......A.A.......',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OSAAAAAAAAAAAO.',
      'OOSAAWWWWWWAAASO',
      'OHO.OAAAAAAAO...',
      '.OO..OOOOOOO....',
      '................',
      '................',
      '................',
    ],
    [
      '......A.A.......',
      '.....A...A......',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OSAAAAAAAAAAAO.',
      '.OOSAAWWWWAAASO.',
      'OHO.OAAAAAAAO...',
      'OO...OOOOOOO....',
      '................',
      '................',
      '................',
    ],
  ],
  walk: [
    [
      '.......A........',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OSAAAAAAAAAAAO.',
      'OOSAAWWWWWWAAASO',
      'OHO.OAAAAAAAO...',
      '.OO..OOOOOOO....',
      '................',
      '................',
      '................',
      '................',
    ],
    [
      '......A.A.......',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OSAAAAAAAAAAAO.',
      'OO.OAAWWWWAAASO.',
      'OHO.OAAAAAAAO...',
      'OO...OOOOOOO....',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  work: [
    [
      '.....W...W......',
      '......A.A.......',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      'OOPPPPPPPPPPPPOO',
      'OHOSAAAAAAAAAAHO',
      'OO.OAAWWWWAAAO.O',
      '....OAAAAAAAO...',
      '.....OOOOOOO....',
      '................',
      '................',
      '................',
    ],
    [
      '......A.A.......',
      '....W.....W.....',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '.OPPPPPPPPPPPPO.',
      'OOSAAAAAAAAAAASO',
      'OHO.OAAWWWWAAOHO',
      '.OO..OOOOOOO..OO',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  celebrate: [
    [
      '....W..A..W.....',
      '.....A.W.A......',
      '.....OOOOOO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      'OOHPPPPPPPPPPPOO',
      'OHOPPPPPPPPPPOHO',
      '.OOPPCPPPPCPPOO.',
      '..OPPPPPPPPPPO..',
      '..OSAAAAAAAAAO..',
      '...OAAWWWWAAO...',
      '....OOOOOOOO....',
      '................',
      '................',
      '................',
      '................',
    ],
    [
      '...W.......W....',
      '.....A.W.A......',
      '....OOOOOOO.....',
      '..OOHHHHHHHOO...',
      '.OHPPPPPPPPPPO..',
      'OHOPPPPPPPPPPOHO',
      'OO.OPPPPPPPPO.OO',
      '...OPCPPPPCPO...',
      '..OSAAAAAAAAAO..',
      '...OAAWWWWAAO...',
      '....OOOOOOOO....',
      '................',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '................',
    '................',
    '.....OOOOOO.....',
    '...OOHHHHHHOO...',
    '..OHPPPPPPPPHO..',
    '.OHPPPPPPPPPPPO.',
    '.OPPPCPPPPCPPPO.',
    '.OSAAAAAAAAAAAO.',
    'OOSAAWWWWWWAAASO',
    'OOO.OOOOOOOOOOO.',
    '................',
    '................',
    '................',
  ],
  eyes: { lx: 5, rx: 10, y: 6 },
};

const MUSE_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '.......AA.......',
      '......AWWA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '...OSPP..PPSO...',
      '....OO....OO....',
      '................',
      '................',
      '................',
    ],
    [
      '.......WW.......',
      '......AAAA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '....OSP..PSO....',
      '.....OO..OO.....',
      '................',
      '................',
      '................',
    ],
  ],
  walk: [
    [
      '.......AA.......',
      '......AWWA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '..OSPP....PPSO..',
      '..OOO......OO...',
      '................',
      '................',
      '................',
    ],
    [
      '.......WW.......',
      '......AAAA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '...OSP....PSO...',
      '....OO...OOO....',
      '................',
      '................',
      '................',
    ],
  ],
  work: [
    [
      '.......AA.......',
      '......AWWA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      'OOPPPPPPPPPPPPOO',
      'OHOPPCPPPPCPPOHO',
      'OO.OPPPPPPPPO.OO',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '....OSP..PSO....',
      '.....OO..OO.....',
      '................',
      '................',
      '................',
    ],
    [
      '.......WW.......',
      '......AAAA......',
      '.....OAAAAO.....',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      'OOHPPPPPPPPPPPOO',
      'OHOPPPPPPPPPPOHO',
      'OO.OPCPPPPCPO.OO',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '...OSPP..PPSO...',
      '....OO....OO....',
      '................',
      '................',
      '................',
    ],
  ],
  celebrate: [
    [
      '.AA....WW....AA.',
      'OHO...AAAA...OHO',
      '.OO..OAAAAO..OO.',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '....OSP..PSO....',
      '.....OO..OO.....',
      '................',
      '................',
      '................',
      '................',
    ],
    [
      '..WW...AA...WW..',
      '.OHO..AWWA..OHO.',
      '..OO.OAAAAO.OO..',
      '...OOHHHHHHOO...',
      '..OHPPPPPPPPHO..',
      '.OHPPPPPPPPPPPO.',
      '.OPPPCPPPPCPPPO.',
      '..OPPPPPPPPPPO..',
      '..OSPPPPPPPPSO..',
      '...OSSSSSSSSO...',
      '...OSPP..PPSO...',
      '....OO....OO....',
      '................',
      '................',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '................',
    '.......AA.......',
    '.....OAAAAO.....',
    '...OOHHHHHHOO...',
    '..OHPPPPPPPPHO..',
    '.OHPPPPPPPPPPPO.',
    '.OPPPCPPPPCPPPO.',
    '..OSPPPPPPPPSO..',
    '..OSSSSSSSSSSO..',
    '..OOOOOOOOOOOO..',
    '................',
    '................',
    '................',
  ],
  eyes: { lx: 5, rx: 10, y: 6 },
};

const CURSOR_BLUEPRINT: MascotSpriteBlueprint = {
  idle: [
    [
      '.......OO.......',
      '......OAAO......',
      '.....OAWWAO.....',
      '...OOOOOOOOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPAAAAAPPOO.',
      '.OPPPSPPPPPSPPO.',
      '..OSSSSSSSSSSO..',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
    [
      '................',
      '.......OO.......',
      '......OAAO......',
      '...OOOWWWWOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPAAAAAPPOO.',
      '.OPPPSPPPPPSPPO.',
      '..OSSSSSSSSSSO..',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
  ],
  walk: [
    [
      '.......OO.......',
      '......OAAO......',
      '.....OAWWAO.....',
      '...OOOOOOOOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPAAAAAPPOO.',
      '..OPPSPPPPPSPO..',
      '..OSSSSSSSSSSO..',
      '..OSSO....OSSO..',
      '..OOOO.....OOO..',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '......OAAO......',
      '.....OAWWAO.....',
      '...OOOOOOOOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '.OOPPPAAAAAPPOO.',
      '..OPPSPPPPPSPO..',
      '..OSSSSSSSSSSO..',
      '...OSSO..OSSO...',
      '..OOO....OOOO...',
      '................',
      '................',
    ],
  ],
  work: [
    [
      '.......OO.......',
      '......OAAO......',
      '.....OAWWAO.....',
      '...OOOOOOOOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '.OOPDDDDDDDDPOO.',
      'OAOPPPPPPPPPPOAO',
      'OO.OPPAAAAPPO.OO',
      '...OPSPPPPSPO...',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
    [
      '.......OO.......',
      '......OWWO......',
      '.....OAAAAO.....',
      '...OOOOOOOOOO...',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '.OOPPPPPPPPPPOO.',
      'OAOPPPAAAAAPPOAO',
      'OO.OPSPPPPSPO.OO',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
    ],
  ],
  celebrate: [
    [
      '.OO....OO....OO.',
      'OAO...OAAO...OAO',
      'OPO..OAWWAO..OPO',
      '.OO.OOOOOOOO.OO.',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '..OPPPAAAAAPPO..',
      '...OSSSSSSSSO...',
      '...OSSO..OSSO...',
      '...OOOO..OOOO...',
      '................',
      '................',
      '................',
    ],
    [
      '..OO...OO...OO..',
      '.OAO..OWWO..OAO.',
      '.OPO.OAAAAO.OPO.',
      '..OOOOOOOOOOOO..',
      '..OHHHHHHHHHHO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPDDDDDDDDPO..',
      '..OPPPPPPPPPPO..',
      '..OPPPAAAAAPPO..',
      '...OSSSSSSSSO...',
      '..OSSO....OSSO..',
      '..OOOO....OOOO..',
      '................',
      '................',
      '................',
    ],
  ],
  defeat: [
    '................',
    '................',
    '................',
    '.......OO.......',
    '......OAAO......',
    '...OOOOOOOOOO...',
    '..OHHHHHHHHHHO..',
    '..OPDDDDDDDDPO..',
    '..OPDDDDDDDDPO..',
    '..OPDDDDDDDDPO..',
    '.OOPPPPPPPPPPOO.',
    '.OPPPSPPPPPSPPO.',
    '..OSSSSSSSSSSO..',
    '.OOSOOOOOOOOSSO.',
    '.OOO........OOO.',
    '................',
  ],
  eyes: { lx: 5, rx: 10, y: 6, darkVisor: true },
};

const BLUEPRINTS: Record<AgentMascotId, MascotSpriteBlueprint> = {
  claude: CLAUDE_BLUEPRINT,
  antigravity: ANTIGRAVITY_BLUEPRINT,
  codex: CODEX_BLUEPRINT,
  deepseek: DEEPSEEK_BLUEPRINT,
  muse: MUSE_BLUEPRINT,
  cursor: CURSOR_BLUEPRINT,
  generic: CURSOR_BLUEPRINT,
};

function selectGrid(
  blueprint: MascotSpriteBlueprint,
  pose: MascotPose,
  frame: number,
): string[] {
  const f = Math.abs(Math.floor(frame)) % 2;
  switch (pose) {
    case 'walk':
      return blueprint.walk[f] ?? blueprint.idle[0];
    case 'work':
      return blueprint.work[f] ?? blueprint.idle[0];
    case 'celebrate':
      return blueprint.celebrate[f] ?? blueprint.idle[0];
    case 'defeat':
      return blueprint.defeat;
    case 'panic':
    case 'shock':
    case 'overheat':
      return blueprint.work[f] ?? blueprint.idle[0];
    case 'think':
    case 'cool':
    case 'idle':
    default:
      return blueprint.idle[f] ?? blueprint.idle[0];
  }
}

function defaultEyesForPose(pose: MascotPose, blink?: boolean): MascotEyeExpression {
  if (blink && (pose === 'idle' || pose === 'think' || pose === 'walk')) {
    return 'blink';
  }
  switch (pose) {
    case 'celebrate':
      return 'happy';
    case 'shock':
    case 'panic':
      return 'wide';
    case 'overheat':
      return 'squint';
    case 'cool':
      return 'cool';
    case 'defeat':
      return 'sad';
    case 'work':
      return 'squint';
    default:
      return 'normal';
  }
}

function colorForToken(token: string, palette: MascotPalette, isSubagent?: boolean): string | null {
  switch (token) {
    case 'O':
      return palette.outline;
    case 'P':
      return isSubagent ? palette.highlight : palette.primary;
    case 'H':
      return isSubagent ? palette.accentBright : palette.highlight;
    case 'S':
      return isSubagent ? palette.primary : palette.shadow;
    case 'A':
      return palette.accent;
    case 'W':
      return palette.accentBright;
    case 'C':
      return palette.cheek;
    case 'D':
      return '#0B1221';
    default:
      return null;
  }
}

function drawEyes(
  ctx: CanvasRenderingContext2D,
  expression: MascotEyeExpression,
  blueprint: MascotSpriteBlueprint,
  palette: MascotPalette,
  originX: number,
  originY: number,
  pxW: number,
  pxH: number,
  frame: number,
  sunglassesDrop = 1,
): void {
  const { lx, rx, y, darkVisor } = blueprint.eyes;
  const eyeColor = palette.eye;
  const glint = '#FFFFFF';

  const put = (col: number, row: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(originX + col * pxW),
      Math.round(originY + row * pxH),
      Math.ceil(pxW),
      Math.ceil(pxH),
    );
  };

  if (expression === 'blink') {
    for (const ex of [lx, rx]) {
      put(ex, y + 1, eyeColor);
      put(ex + 1, y + 1, eyeColor);
    }
    return;
  }

  if (expression === 'happy') {
    for (const ex of [lx, rx]) {
      put(ex, y + 1, eyeColor);
      put(ex + 1, y, eyeColor);
      put(ex + 2 > 13 ? ex : ex + 1, y, eyeColor);
      if (darkVisor) {
        put(ex, y, glint);
      }
    }
    return;
  }

  if (expression === 'wide') {
    for (const ex of [lx, rx]) {
      put(ex - 1, y, '#FFFFFF');
      put(ex, y, '#FFFFFF');
      put(ex - 1, y + 1, '#FFFFFF');
      put(ex, y + 1, '#FFFFFF');
      put(ex, y + 1, '#0F172A');
    }
    return;
  }

  if (expression === 'dizzy') {
    const spin = Math.abs(Math.floor(frame)) % 2;
    for (const ex of [lx, rx]) {
      put(ex, y, spin === 0 ? '#FBBF24' : '#FFFFFF');
      put(ex + 1, y + 1, spin === 0 ? '#FBBF24' : '#FFFFFF');
      put(ex + 1, y, spin === 0 ? '#0F172A' : '#FBBF24');
      put(ex, y + 1, spin === 0 ? '#0F172A' : '#FBBF24');
    }
    return;
  }

  if (expression === 'squint') {
    for (const ex of [lx, rx]) {
      put(ex, y, eyeColor);
      put(ex + 1, y, eyeColor);
      put(ex, y + 1, darkVisor ? glint : eyeColor);
    }
    return;
  }

  if (expression === 'sad') {
    put(lx, y + 1, eyeColor);
    put(lx + 1, y + 2, eyeColor);
    put(rx, y + 2, eyeColor);
    put(rx + 1, y + 1, eyeColor);
    return;
  }

  // Normal expressive eyes
  for (const ex of [lx, rx]) {
    put(ex, y, eyeColor);
    put(ex, y + 1, eyeColor);
    put(ex + 1, y + 1, eyeColor);
    put(ex + 1, y, darkVisor ? '#E0F2FE' : glint);
  }

  // Cool pixel sunglasses descending for ONE-SHOT / cool pose
  if (expression === 'cool') {
    const drop = Math.max(0, Math.min(1, sunglassesDrop));
    const offsetRows = Math.round((1 - drop) * -6);
    const sy = y + offsetRows;
    // Frame bar + dual dark lenses with diagonal white sheen
    for (let c = lx - 1; c <= rx + 2; c += 1) {
      put(c, sy, '#090D16');
    }
    for (const ex of [lx, rx]) {
      put(ex - 1, sy + 1, '#090D16');
      put(ex, sy + 1, '#090D16');
      put(ex + 1, sy + 1, '#090D16');
      put(ex, sy + 2, '#090D16');
      put(ex + 1, sy + 2, '#090D16');
      // Crisp specular highlight pixels on lenses
      put(ex, sy + 1, '#38BDF8');
      put(ex + 1, sy + 1, '#F8FAFC');
    }
  }
}

function drawMascotSignatureProps(
  ctx: CanvasRenderingContext2D,
  mascotId: AgentMascotId,
  palette: MascotPalette,
  pose: MascotPose,
  originX: number,
  originY: number,
  pxW: number,
  pxH: number,
  frame: number,
): void {
  const put = (col: number, row: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(originX + col * pxW),
      Math.round(originY + row * pxH),
      Math.ceil(pxW),
      Math.ceil(pxH),
    );
  };

  const phase = Math.abs(Math.floor(frame)) % 4;

  if (mascotId === 'antigravity') {
    // Zero-gravity floating pixel ring beneath mascot + twinkling corner sparks
    const ringY = 15;
    for (let c = 4; c <= 11; c += 1) {
      put(c, ringY, c % 2 === phase % 2 ? '#A78BFA' : '#60A5FA');
    }
    put(3, ringY, '#38BDF8');
    put(12, ringY, '#38BDF8');
    // Orbiting star sparks
    const sparkOffsets: Array<[number, number]> = [
      [1, 2],
      [14, 3],
      [2, 12],
      [13, 11],
    ];
    const active = sparkOffsets[phase];
    const secondary = sparkOffsets[(phase + 2) % 4];
    if (active) put(active[0], active[1], '#F8FAFC');
    if (secondary) put(secondary[0], secondary[1], '#C4B5FD');
  } else if (mascotId === 'deepseek') {
    // Rising pixel bubbles / water sparks above blowhole
    const bubbleY = 1 - (phase % 2);
    put(7, Math.max(0, bubbleY), '#93C5FD');
    put(9, Math.max(0, bubbleY + 1), '#EFF6FF');
    if (phase === 0 || phase === 2) {
      put(15, 7, '#60A5FA');
      put(15, 9, '#EFF6FF');
    }
  } else if (mascotId === 'muse') {
    // Tiny glowing floating paintbrush beside Muse
    const brushBob = phase % 2 === 0 ? 0 : -1;
    const bx = 14;
    const by = (pose === 'work' ? 5 : 6) + brushBob;
    put(bx, by, '#FBBF24'); // glowing paint tip
    put(bx + 1, by - 1, '#F472B6'); // magic spark
    put(bx, by + 1, '#E2E8F0'); // ferrule
    put(bx, by + 2, '#92400E'); // handle
    put(bx, by + 3, '#78350F'); // handle bottom
  } else if (mascotId === 'codex') {
    // Subtle glowing antenna core pulse
    if (phase % 2 === 0) {
      put(7, 1, palette.accentBright);
      put(8, 1, palette.accent);
    }
  }
}

/**
 * Draw a 100% procedural 16x16 pixel-art mascot centered at (cx, cy).
 * Enforces crisp integer pixel scaling and imageSmoothingEnabled = false.
 */
export function drawMascotSprite(
  ctx: CanvasRenderingContext2D,
  mascotId: AgentMascotId,
  pose: MascotPose,
  cx: number,
  cy: number,
  pixelScale: number,
  frame: number,
  options: MascotDrawOptions = {},
): void {
  const palette = getMascotPalette(mascotId);
  const blueprint = BLUEPRINTS[mascotId] ?? BLUEPRINTS.generic;
  const grid = selectGrid(blueprint, pose, frame);

  const px = Math.max(1, Math.round(pixelScale));
  const squashX = options.squashX ?? 1;
  const squashY = options.squashY ?? 1;
  const pxW = Math.max(1, px * squashX);
  const pxH = Math.max(1, px * squashY);
  const facing = options.facing ?? 1;

  const spriteW = 16 * pxW;
  const spriteH = 16 * pxH;
  const originX = Math.round(cx - spriteW / 2);
  // Anchor bottom cleanly so squash/stretch keeps feet grounded!
  const originY = Math.round(cy + 8 * px - spriteH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (options.alpha !== undefined) {
    ctx.globalAlpha = options.alpha;
  }

  if (facing === -1) {
    ctx.translate(Math.round(cx), 0);
    ctx.scale(-1, 1);
    ctx.translate(-Math.round(cx), 0);
  }

  // Crisp 1px dark outer silhouette halo separating sprite cleanly from dark arena backgrounds
  if (!options.isSubagent && px >= 2) {
    ctx.fillStyle = '#04070E';
    const haloPad = Math.max(1, Math.round(px * 0.25));
    for (let row = 0; row < grid.length; row += 1) {
      const line = grid[row];
      if (!line) continue;
      for (let col = 0; col < line.length; col += 1) {
        const token = line[col];
        if (!token || token === '.') continue;
        const rx = Math.round(originX + col * pxW);
        const ry = Math.round(originY + row * pxH);
        const rw = Math.ceil(pxW);
        const rh = Math.ceil(pxH);
        ctx.fillRect(rx - haloPad, ry, rw + haloPad * 2, rh);
        ctx.fillRect(rx, ry - haloPad, rw, rh + haloPad * 2);
      }
    }
  }

  // Draw pixel body matrix with 3-tone directional rim-highlight & deep-shadow shading
  for (let row = 0; row < grid.length; row += 1) {
    const line = grid[row];
    if (!line) continue;
    const prevLine = row > 0 ? grid[row - 1] : undefined;
    const nextLine = row + 1 < grid.length ? grid[row + 1] : undefined;
    for (let col = 0; col < line.length; col += 1) {
      const token = line[col];
      if (!token || token === '.') continue;
      let color = colorForToken(token, palette, options.isSubagent);
      if (!color) continue;

      if (!options.isSubagent) {
        const above = prevLine?.[col];
        const below = nextLine?.[col];
        const right = line[col + 1];
        // Rim/edge top highlight along upper contour of 'H' pixels
        if (token === 'H' && (above === 'O' || above === '.' || above === undefined) && col % 2 === 1) {
          color = palette.rimHighlight;
        }
        // Subtle 3rd-tone deep shadow along lower-right contour of 'S' pixels
        else if (token === 'S' && (below === 'O' || right === 'O')) {
          color = palette.deepShadow;
        }
      }

      ctx.fillStyle = color;
      ctx.fillRect(
        Math.round(originX + col * pxW),
        Math.round(originY + row * pxH),
        Math.ceil(pxW),
        Math.ceil(pxH),
      );
    }
  }

  // Optional overheat / damage tint pass clipped to occupied body pixels
  if (options.tintColor && (options.tintAlpha ?? 0) > 0) {
    ctx.save();
    ctx.globalAlpha = (options.alpha ?? 1) * (options.tintAlpha ?? 0.35);
    ctx.fillStyle = options.tintColor;
    for (let row = 0; row < grid.length; row += 1) {
      const line = grid[row];
      if (!line) continue;
      for (let col = 0; col < line.length; col += 1) {
        const token = line[col];
        if (!token || token === '.' || token === 'O') continue;
        ctx.fillRect(
          Math.round(originX + col * pxW),
          Math.round(originY + row * pxH),
          Math.ceil(pxW),
          Math.ceil(pxH),
        );
      }
    }
    ctx.restore();
  }

  // Expressive eyes layer (adjusted slightly for defeat slouch)
  const eyeOffsetY = pose === 'defeat' ? 3 : 0;
  const eyeExpression = options.eyeOverride ?? defaultEyesForPose(pose, options.blink);
  drawEyes(
    ctx,
    eyeExpression,
    blueprint,
    palette,
    originX,
    originY + eyeOffsetY * pxH,
    pxW,
    pxH,
    frame,
    options.sunglassesDrop ?? 1,
  );

  // Signature species props (Antigravity ring, DeepSeek bubbles, Muse brush, Codex antenna)
  if (!options.isSubagent) {
    drawMascotSignatureProps(ctx, mascotId, palette, pose, originX, originY, pxW, pxH, frame);
  }

  ctx.restore();
}

function moodToPoseAndEyes(mood: MascotMood): {
  pose: MascotPose;
  eyeOverride?: MascotEyeExpression;
  bgAccent: string;
} {
  switch (mood) {
    case 'victory':
      return { pose: 'celebrate', eyeOverride: 'happy', bgAccent: '#10B981' };
    case 'happy':
      return { pose: 'idle', eyeOverride: 'happy', bgAccent: '#34D399' };
    case 'focused':
      return { pose: 'work', eyeOverride: 'squint', bgAccent: '#00F0FF' };
    case 'stressed':
      return { pose: 'overheat', eyeOverride: 'wide', bgAccent: '#FF3B5C' };
    case 'defeat':
      return { pose: 'defeat', eyeOverride: 'sad', bgAccent: '#94A3B8' };
    case 'cool':
      return { pose: 'cool', eyeOverride: 'cool', bgAccent: '#F59E0B' };
    case 'neutral':
    default:
      return { pose: 'idle', bgAccent: '' };
  }
}

/**
 * Draw a framed crisp pixel-art mascot portrait for Fighter Card, Match History, and Video Exports.
 */
export function drawMascotPortrait(
  ctx: CanvasRenderingContext2D,
  mascotId: AgentMascotId,
  x: number,
  y: number,
  size: number,
  mood: MascotMood = 'neutral',
): void {
  const palette = getMascotPalette(mascotId);
  const { pose, eyeOverride, bgAccent } = moodToPoseAndEyes(mood);
  const accent = bgAccent || palette.glow;
  const ix = Math.round(x);
  const iy = Math.round(y);
  const s = Math.max(16, Math.round(size));

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Dark esports pixel portrait frame
  ctx.fillStyle = '#0D1322';
  ctx.fillRect(ix, iy, s, s);

  // Stepped pixel inner glow backdrop
  const innerPad = Math.max(2, Math.round(s * 0.08));
  ctx.fillStyle = accent;
  ctx.globalAlpha = 0.16;
  ctx.fillRect(ix + innerPad, iy + innerPad, s - innerPad * 2, s - innerPad * 2);

  // Subtle horizontal pixel scanlines
  ctx.fillStyle = '#070A12';
  ctx.globalAlpha = 0.28;
  for (let row = iy + 2; row < iy + s - 2; row += 4) {
    ctx.fillRect(ix + 2, row, s - 4, 1);
  }
  ctx.globalAlpha = 1;

  // Crisp integer-scaled mascot centered inside portrait
  const pixelScale = Math.max(1, Math.floor((s * 0.78) / 16));
  const cx = Math.round(ix + s / 2);
  const cy = Math.round(iy + s * 0.54);
  drawMascotSprite(ctx, mascotId, pose, cx, cy, pixelScale, 0, {
    eyeOverride,
    tintColor: mood === 'stressed' ? '#FF3B5C' : undefined,
    tintAlpha: mood === 'stressed' ? 0.25 : 0,
  });

  // Outer pixel border & tactical corner accent ticks
  ctx.strokeStyle = '#26324A';
  ctx.lineWidth = 1;
  ctx.strokeRect(ix + 0.5, iy + 0.5, s - 1, s - 1);

  const corner = Math.max(3, Math.round(s * 0.14));
  ctx.fillStyle = accent;
  ctx.fillRect(ix, iy, corner, 2);
  ctx.fillRect(ix, iy, 2, corner);
  ctx.fillRect(ix + s - corner, iy + s - 2, corner, 2);
  ctx.fillRect(ix + s - 2, iy + s - corner, 2, corner);

  ctx.restore();
}

/**
 * Draw a compact crisp pixel mini-icon for the Map view & subagent indicators.
 * When isSubagent is true, draws a glowing palette-matched mini clone badge.
 */
export function drawMascotMiniIcon(
  ctx: CanvasRenderingContext2D,
  mascotId: AgentMascotId,
  cx: number,
  cy: number,
  size: number,
  isSubagent = false,
): void {
  const palette = getMascotPalette(mascotId);
  const s = Math.max(8, Math.round(size));
  const icx = Math.round(cx);
  const icy = Math.round(cy);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Soft pixel halo badge underneath for strong readability over dark map grid
  const half = Math.round(s / 2);
  ctx.fillStyle = isSubagent ? palette.accent : palette.glow;
  ctx.globalAlpha = isSubagent ? 0.34 : 0.25;
  ctx.fillRect(icx - half - 1, icy - half - 1, s + 2, s + 2);
  ctx.globalAlpha = 1;

  // Integer pixel scale fitting 16x16 sprite into target size
  const pixelScale = Math.max(1, Math.round(s / 16));
  drawMascotSprite(ctx, mascotId, 'idle', icx, icy, pixelScale, 0, {
    isSubagent,
  });

  if (isSubagent) {
    // Crisp 1px bright accent pixel ring corners to distinguish helper clones on Map
    ctx.fillStyle = palette.accentBright;
    ctx.fillRect(icx - half - 1, icy - half - 1, 2, 2);
    ctx.fillRect(icx + half - 1, icy - half - 1, 2, 2);
  }

  ctx.restore();
}

/**
 * Draw a crisp pixel-stepped oval ground contact shadow that scales cleanly
 * with jump altitude and floating species elevation.
 */
export function drawMascotGroundShadow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  groundY: number,
  pixelScale: number,
  hopOffsetPx = 0,
  floats = false,
): void {
  const px = Math.max(1, Math.round(pixelScale));
  const altitudeRatio = Math.max(0, Math.min(1, hopOffsetPx / (26 * px)));
  const baseFactor = floats ? 0.86 : 1;
  const scale = Math.max(0.42, baseFactor * (1 - altitudeRatio * 0.52));
  const rx = Math.max(px * 3, Math.round(7 * px * scale));
  const ry = Math.max(2, Math.round(1.4 * px * scale));
  const icx = Math.round(cx);
  const igy = Math.round(groundY);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  // Outer soft pixel-oval step
  ctx.fillStyle = `rgba(3, 7, 16, ${(0.38 * scale).toFixed(2)})`;
  ctx.fillRect(icx - rx, igy - Math.round(ry * 0.5), rx * 2, ry);
  ctx.fillRect(icx - Math.round(rx * 0.78), igy - ry, Math.round(rx * 1.56), ry * 2);

  // Inner dense contact core
  ctx.fillStyle = `rgba(2, 5, 12, ${(0.72 * scale).toFixed(2)})`;
  ctx.fillRect(icx - Math.round(rx * 0.62), igy - Math.round(ry * 0.6), Math.round(rx * 1.24), Math.max(2, Math.round(ry * 1.2)));
  ctx.restore();
}

/** Convenience aliases preserved for broad component compatibility */
export const drawMascot = drawMascotSprite;
export const drawMiniPortrait = drawMascotPortrait;
