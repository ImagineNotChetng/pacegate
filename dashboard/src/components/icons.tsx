// Small stroke icon set (16px grid, 1.6 stroke). Decorative: always aria-hidden.
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

function I({ children, size = 18 }: { children: React.ReactNode; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" className="shrink-0">{children}</svg>
}

export const Icon = {
  overview: () => <I><path {...P} d="M3.5 14.5a6.5 6.5 0 1 1 13 0" /><path {...P} d="M10 14.5l3-4" /><circle cx="10" cy="14.5" r="1.3" fill="currentColor" /></I>,
  users: () => <I><circle {...P} cx="7.5" cy="7" r="2.8" /><path {...P} d="M2.5 16c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" /><path {...P} d="M13 4.6a2.6 2.6 0 0 1 0 5M14.5 12.2c1.6.4 2.6 1.7 3 3.8" /></I>,
  teams: () => <I><rect {...P} x="3" y="3" width="5.5" height="5.5" rx="1.4" /><rect {...P} x="11.5" y="3" width="5.5" height="5.5" rx="1.4" /><rect {...P} x="3" y="11.5" width="5.5" height="5.5" rx="1.4" /><rect {...P} x="11.5" y="11.5" width="5.5" height="5.5" rx="1.4" /></I>,
  budgets: () => <I><path {...P} d="M3 15.5h14" /><rect {...P} x="4" y="9" width="3" height="6.5" rx=".8" /><rect {...P} x="8.5" y="5.5" width="3" height="10" rx=".8" /><rect {...P} x="13" y="11" width="3" height="4.5" rx=".8" /><path {...P} d="M3 4h14" strokeDasharray="1.6 2" /></I>,
  alerts: () => <I><path {...P} d="M5 13.5V9a5 5 0 0 1 10 0v4.5l1.3 1.5H3.7z" /><path {...P} d="M8.3 17.2a1.9 1.9 0 0 0 3.4 0" /></I>,
  enroll: () => <I><rect {...P} x="2.5" y="4" width="15" height="10" rx="1.6" /><path {...P} d="M7 17h6M10 14v3M6 8l2 1.5L6 11" /><path {...P} d="M10 11h3.5" /></I>,
  settings: () => <I><circle {...P} cx="10" cy="10" r="2.4" /><path {...P} d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4" /></I>,
  audit: () => <I><path {...P} d="M5 2.8h7l3 3v11.4H5z" /><path {...P} d="M12 2.8v3h3M7.5 10h5M7.5 13h5" /></I>,
  menu: () => <I><path {...P} d="M3 6h14M3 10h14M3 14h14" /></I>,
  close: () => <I><path {...P} d="M5 5l10 10M15 5L5 15" /></I>,
  sun: () => <I size={16}><circle {...P} cx="10" cy="10" r="3.2" /><path {...P} d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3L6 14M14 6l1.3-1.3" /></I>,
  moon: () => <I size={16}><path {...P} d="M16 12.2A6.5 6.5 0 0 1 7.8 4a6.5 6.5 0 1 0 8.2 8.2z" /></I>,
  logout: () => <I size={16}><path {...P} d="M8 4H4.5v12H8M12 6.5L15.5 10 12 13.5M15.5 10H8" /></I>,
  plus: () => <I size={16}><path {...P} d="M10 4v12M4 10h12" /></I>,
  pause: () => <I size={16}><path {...P} d="M7.5 5v10M12.5 5v10" /></I>,
  play: () => <I size={16}><path {...P} d="M6.5 4.8l9 5.2-9 5.2z" /></I>,
  download: () => <I size={16}><path {...P} d="M10 3.5v9M6.5 9l3.5 3.5L13.5 9M4 16h12" /></I>,
  back: () => <I size={16}><path {...P} d="M12 4.5L6.5 10l5.5 5.5" /></I>,
  search: () => <I size={16}><circle {...P} cx="9" cy="9" r="5" /><path {...P} d="M13 13l3.5 3.5" /></I>,
  trash: () => <I size={16}><path {...P} d="M4 6h12M8 6V4h4v2M5.5 6l.7 10h7.6l.7-10" /></I>,
  edit: () => <I size={16}><path {...P} d="M4 16l.6-3L13 4.6l2.4 2.4L7 15.4z" /></I>,
}
