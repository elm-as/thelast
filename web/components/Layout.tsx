import { NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { Icon, type IconName } from './Icon.tsx'

const TABS: { to: string; icon: IconName; label: string }[] = [
  { to: '/', icon: 'cours', label: 'Cours' },
  { to: '/micro', icon: 'micro', label: 'Micro' },
  { to: '/reglages', icon: 'reglages', label: 'Réglages' },
]

export function Layout() {
  const { pathname } = useLocation()
  return (
    <div className="shell">
      <main className="shell-main">
        <Outlet />
      </main>
      <nav className="tabbar" aria-label="Navigation principale">
        <span className="tabbar-brand"><img src="/icon.svg" alt="" width="36" height="36" />TheLast</span>
        {TABS.map(({ to, icon, label }) => (
          <NavLink key={to} to={to}
            className={({ isActive }) =>
              isActive || (to === '/' && pathname.startsWith('/cours')) ? 'tab is-active' : 'tab'}>
            <Icon name={icon} />
            <span className="tab-label">{label}</span>
          </NavLink>
        ))}
      </nav>
      <ScrollRestoration />
    </div>
  )
}
