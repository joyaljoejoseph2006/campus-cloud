import { useState } from 'react';
import { Clock, RefreshCw, XCircle } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';

export function PendingStatusPage() {
  const { profile, refreshProfile, signOut } = useAuth();
  const [checking, setChecking] = useState(false);

  const isRejected = profile?.status === 'rejected';

  async function handleRefresh() {
    setChecking(true);
    try {
      await refreshProfile();
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="main-container" style={{ maxWidth: '540px', paddingTop: '2.5rem' }}>
      <div className="card" style={{ textAlign: 'center' }}>
        <div style={{ marginBottom: '0.75rem' }}>
          {isRejected ? (
            <XCircle size={40} color="#b91c1c" />
          ) : (
            <Clock size={40} color="#b45309" />
          )}
        </div>

        <h2 className="card-title" style={{ marginBottom: '0.4rem' }}>
          {isRejected ? 'Account Request Rejected' : 'Waiting for Admin Approval'}
        </h2>

        <p className="muted" style={{ marginTop: 0 }}>
          {isRejected
            ? 'Your registration was rejected by the department administrator. Contact your department admin if you believe this is a mistake.'
            : 'Your account is currently pending verification. All department resources (classes, assignments, and personal drive) are locked until an admin approves your account.'}
        </p>

        <div
          style={{
            textAlign: 'left',
            background: 'var(--surface-muted)',
            border: '1px solid var(--border)',
            borderRadius: '8px',
            padding: '0.9rem',
            margin: '1rem 0',
            fontSize: '0.9rem',
          }}
        >
          <div>
            <strong>Name:</strong> {profile?.full_name}
          </div>
          <div>
            <strong>Register No:</strong> {profile?.register_number}
          </div>
          <div>
            <strong>E-mail:</strong> {profile?.email}
          </div>
          <div>
            <strong>Status:</strong>{' '}
            <span className={`badge badge-${profile?.status || 'pending'}`}>
              {profile?.status || 'pending'}
            </span>
          </div>
          <div>
            <strong>Registered:</strong> {formatIST(profile?.created_at)}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRefresh}
            disabled={checking}
          >
            <RefreshCw size={16} />
            {checking ? 'Checking...' : 'Check Status'}
          </button>
          <button type="button" className="btn btn-secondary" onClick={signOut}>
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
