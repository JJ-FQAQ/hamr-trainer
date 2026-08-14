export type TabId = 'train' | 'presets' | 'builder' | 'history' | 'settings'

export interface TabDef {
  id: TabId
  label: string
  glyph: string
}

export const TABS: readonly TabDef[] = [
  { id: 'train', label: 'Train', glyph: '⏱' },
  { id: 'presets', label: 'Presets', glyph: '★' },
  { id: 'builder', label: 'Builder', glyph: '＋' },
  { id: 'history', label: 'History', glyph: '≡' },
  { id: 'settings', label: 'Settings', glyph: '⚙' },
]
