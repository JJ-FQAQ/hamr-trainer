import type { TabId } from '../pages/tabs'
import { TABS } from '../pages/tabs'

interface Props {
  active: TabId
  onSelect: (tab: TabId) => void
}

export function BottomTabBar({ active, onSelect }: Props) {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`tabbar__btn${active === tab.id ? ' is-active' : ''}`}
          aria-current={active === tab.id ? 'page' : undefined}
          onClick={() => onSelect(tab.id)}
        >
          <span className="tabbar__icon" aria-hidden="true">
            {tab.glyph}
          </span>
          <span className="tabbar__label">{tab.label}</span>
        </button>
      ))}
    </nav>
  )
}
