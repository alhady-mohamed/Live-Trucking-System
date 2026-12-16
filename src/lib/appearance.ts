export type ThemeMode = 'light' | 'dark' | 'system';

export type SystemColorId =
  | 'ocean'
  | 'indigo'
  | 'emerald'
  | 'amber'
  | 'crimson'
  | 'slate';

export interface SystemColorPreset {
  id: SystemColorId;
  name: string;
  description: string;
  primary: string;
  hover: string;
  soft: string;
  darkAccent: string;
}

export const SYSTEM_COLOR_PRESETS: SystemColorPreset[] = [
  {
    id: 'ocean',
    name: 'Ocean Navy',
    description: 'Default corridor & maritime navy',
    primary: '#0F4C81',
    hover: '#0C3D68',
    soft: '#EFF6FC',
    darkAccent: '#38BDF8',
  },
  {
    id: 'indigo',
    name: 'Royal Indigo',
    description: 'Deep dispatch & command indigo',
    primary: '#3730A3',
    hover: '#312E81',
    soft: '#EEF2FF',
    darkAccent: '#818CF8',
  },
  {
    id: 'emerald',
    name: 'Emerald Corridor',
    description: 'Freight green & customs clearance',
    primary: '#047857',
    hover: '#065F46',
    soft: '#ECFDF5',
    darkAccent: '#34D399',
  },
  {
    id: 'amber',
    name: 'Desert Amber',
    description: 'Warm savanna & highway gold',
    primary: '#B45309',
    hover: '#92400E',
    soft: '#FFFBEB',
    darkAccent: '#FBBF24',
  },
  {
    id: 'crimson',
    name: 'Red Sea Crimson',
    description: 'High-priority express freight',
    primary: '#BE123C',
    hover: '#9F1239',
    soft: '#FFF1F2',
    darkAccent: '#FB7185',
  },
  {
    id: 'slate',
    name: 'Graphite Slate',
    description: 'Monochrome executive neutral',
    primary: '#1E293B',
    hover: '#0F172A',
    soft: '#F1F5F9',
    darkAccent: '#94A3B8',
  },
];

export function isValidThemeMode(val: string | null): val is ThemeMode {
  return val === 'light' || val === 'dark' || val === 'system';
}

export function isValidSystemColor(val: string | null): val is SystemColorId {
  return SYSTEM_COLOR_PRESETS.some((p) => p.id === val);
}

export function getSystemColorPreset(id: SystemColorId): SystemColorPreset {
  return SYSTEM_COLOR_PRESETS.find((p) => p.id === id) ?? SYSTEM_COLOR_PRESETS[0];
}
