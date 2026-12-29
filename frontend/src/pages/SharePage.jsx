import { useCallback, useEffect, useState } from 'react';
import { Cloud, Download, RefreshCw } from 'lucide-react';
import { ErrorState, LoadingState } from '../components/StateViews';
import { formatBytes } from '../lib/files';
import { fetchPublicShare } from '../lib/pythonApi';

export function SharePage({ token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [wakeMsg, setWakeMsg] = useState('');
  const [error, setError] = useState('');

  const loadShare = useCallback(async () => {
    setLoading(true);
    setError('');
    setWakeMsg('');
    try {
      const res = await fetchPublicShare(token, setWakeMsg);
      setData(res);
      setWakeMsg('');
    } catch (err) {
      setData(null);
      setWakeMsg('');
      setError(err.message || 'Share link is invalid or has been turned off.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadShare();
  }, [loadShare]);

  return (
    <div className="auth-wrapper">
      <div className="card auth-card">
        <div className="brand" style={{ justifyContent: 'center', marginBottom: '0.5rem' }}>
          <span className="brand-icon">
            <Cloud size={24} />
          </span>
          <span>CampusCloud Shared File</span>
        </div>

        {wakeMsg ? <div className="alert alert-info">{wakeMsg}</div> : null}

        {loading ? (
          <LoadingState message={wakeMsg ? 'Please wait...' : 'Fetching shared file...'} />
        ) : error ? (
          <ErrorState message={error} onRetry={loadShare} />
        ) : data ? (
          <div className="form-stack" style={{ textAlign: 'center', marginTop: '0.5rem' }}>
            <div className="subpanel">
              <strong>{data.file_name}</strong>
              <span className="muted">
                {formatBytes(data.size_bytes)} · Download link valid for {data.expires_in}s
              </span>
            </div>

            <a
              href={data.download_url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary"
              style={{ textDecoration: 'none' }}
            >
              <Download size={16} />
              Download File
            </a>

            <button type="button" className="btn btn-secondary btn-sm" onClick={loadShare}>
              <RefreshCw size={14} />
              Refresh Signed Link
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
