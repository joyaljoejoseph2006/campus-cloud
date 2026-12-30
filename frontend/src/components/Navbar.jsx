import { useEffect, useState } from 'react';
import {
  BookOpen,
  Cloud,
  FolderKanban,
  HardDrive,
  Home,
  LogOut,
  Moon,
  Search,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

function getInitialTheme() {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem('cc-theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function Navbar({ activeTab, onSelectTab }) {
  const { profile, signOut } = useAuth();
  const [theme, setTheme] = useState(getInitialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    window.localStorage.setItem('cc-theme', theme);
  }, [theme]);

  const tabs = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'classes', label: 'Classes', icon: BookOpen },
    { id: 'drive', label: 'Personal Drive', icon: HardDrive },
    { id: 'search', label: 'PDF Search', icon: Search },
  ];

  if (profile?.role === 'administrator' && profile?.status === 'approved') {
    tabs.push({ id: 'admin-classes', label: 'Manage Classes', icon: FolderKanban });
    tabs.push({ id: 'admin-users', label: 'Users & Roles', icon: ShieldCheck });
  }

  const initials = (profile?.full_name || 'U')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="brand-icon" aria-hidden="true">
            <Cloud size={19} strokeWidth={2.2} />
          </span>
          <span>CampusCloud</span>
        </div>

        <div className="topbar-user">
          {profile ? (
            <>
              <span className="user-chip" title={profile.email}>
                <span className="user-avatar" aria-hidden="true">
                  {initials}
                </span>
                <span>
                  {profile.full_name} · {profile.register_number}
                </span>
              </span>
              <span className="badge badge-role">{profile.role}</span>
            </>
          ) : null}

          <button
            type="button"
            className="theme-toggle"
            onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <button type="button" className="btn btn-secondary btn-sm" onClick={signOut}>
            <LogOut size={15} />
            Sign Out
          </button>
        </div>
      </div>

      {profile?.status === 'approved' ? (
        <nav className="nav-tabs" aria-label="Primary navigation">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                className={`nav-tab ${activeTab === tab.id ? 'active' : ''}`}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                onClick={() => onSelectTab(tab.id)}
              >
                <Icon size={15} />
                {tab.label}
              </button>
            );
          })}
        </nav>
      ) : null}
    </header>
  );
}
