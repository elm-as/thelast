import { NavLink, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { useEffect } from 'react'
import type { Review } from '../../shared/types.ts'
import { useData } from '../api.ts'
import { Icon, type IconName } from './Icon.tsx'
import { Toasts } from './Toasts.tsx'

const TABS: { to: string; icon: IconName; label: string }[] = [
  { to: '/', icon: 'cours', label: 'Cours' },
  { to: '/reviser', icon: 'reviser', label: 'Réviser' },
  { to: '/reglages', icon: 'reglages', label: 'Réglages' },
]

export function Layout() {
  const { pathname } = useLocation()
  const { data: review, reload } = useData<Review>('/review')
  useEffect(() => void reload(), [pathname, reload])
  const due = review?.total ?? 0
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
              isActive || (to === '/' && /^\/(cours|recitations)/.test(pathname)) || (to === '/reglages' && /^\/(micro|corbeille|installer)/.test(pathname)) ? 'tab is-active' : 'tab'}>
            <Icon name={icon} />
            <span className="tab-label">{label}</span>
            {to === '/reviser' && due > 0 && <span className="badge">{due > 99 ? '99+' : due}<span className="visually-hidden"> points à revoir</span></span>}
          </NavLink>
        ))}
      </nav>
      <Toasts />
      <ScrollRestoration />
    </div>
  )
}
