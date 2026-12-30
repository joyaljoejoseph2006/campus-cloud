import { BookOpen, FolderKanban, HardDrive, Search, ShieldCheck, UserCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';

export function DashboardPage({ onNavigate }) {
  const { profile } = useAuth();
  const firstName = (profile?.full_name || 'User').split(' ')[0];

  const actions = [
    {
      id: 'classes',
      title: 'Classes & Assignments',
      desc: 'Access notes, deadlines, and submissions',
      icon: BookOpen,
    },
    {
      id: 'drive',
      title: 'Personal Drive',
      desc: 'Private storage & share link toggles',
      icon: HardDrive,
    },
    {
      id: 'search',
      title: 'PDF Search',
      desc: 'Full-text search across indexed PDFs',
      icon: Search,
    },
  ];

  if (profile?.role === 'administrator') {
    actions.push(
      {
        id: 'admin-classes',
        title: 'Manage Classes',
        desc: 'Create classes and assign members',
        icon: FolderKanban,
      },
      {
        id: 'admin-users',
        title: 'Users & Roles',
        desc: 'Approve accounts and update roles',
        icon: ShieldCheck,
      }
    );
  }

  return (
    <div>
      <section className="hero-banner">
        <div>
          <h1 className="hero-title">Welcome back, {firstName}</h1>
          <p className="hero-subtitle">
            BCA Department File-Sharing Portal · Secure Drive, Notes & Assignments
          </p>
        </div>
        <div className="hero-badges">
          <span className="hero-pill">
            <UserCheck size={14} />
            {profile?.status}
          </span>
          <span className="hero-pill">{profile?.role}</span>
        </div>
      </section>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Account Overview</h2>
            <span className={`badge badge-${profile?.status}`}>{profile?.status}</span>
          </div>

          <div className="info-list">
            <div className="info-row">
              <span className="info-label">Full Name</span>
              <span className="info-value">{profile?.full_name}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Register Number</span>
              <span className="info-value">{profile?.register_number}</span>
            </div>
            <div className="info-row">
              <span className="info-label">E-mail</span>
              <span className="info-value">{profile?.email}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Role</span>
              <span className="badge badge-role">{profile?.role}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Member Since</span>
              <span className="info-value">{formatIST(profile?.created_at)}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Quick Actions</h2>
            <span className="muted">Jump straight in</span>
          </div>

          <div className="action-grid">
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <button
                  key={action.id}
                  type="button"
                  className="action-tile"
                  onClick={() => onNavigate(action.id)}
                >
                  <span className="action-tile-icon" aria-hidden="true">
                    <Icon size={17} />
                  </span>
                  <span className="action-tile-title">{action.title}</span>
                  <span className="action-tile-desc">{action.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
