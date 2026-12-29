import { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  Download,
  FileText,
  HardDrive,
  Link2,
  QrCode,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useAuth } from '../hooks/useAuth';
import { formatIST } from '../lib/date';
import {
  createSignedDownloadUrl,
  deleteFileWithStorage,
  formatBytes,
  sanitizeFileName,
} from '../lib/files';
import { indexPdfFile, isPythonApiConfigured } from '../lib/pythonApi';
import { supabase } from '../lib/supabase';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per-file bucket cap

function isPdfFile(fileOrRow) {
  const mime = (fileOrRow?.type || fileOrRow?.mime_type || '').toLowerCase();
  const name = (fileOrRow?.name || fileOrRow?.file_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function renderIndexBadge(status) {
  if (status === 'indexed') return <span className="badge badge-approved">PDF Indexed</span>;
  if (status === 'no_text') return <span className="badge badge-pending">No searchable text</span>;
  if (status === 'pending') return <span className="badge badge-role">Indexing...</span>;
  if (status === 'failed') return <span className="badge badge-rejected">Index failed</span>;
  return null;
}

export function DrivePage() {
  const { user, session } = useAuth();
  const [files, setFiles] = useState([]);
  const [usedBytes, setUsedBytes] = useState(0);
  const [quotaBytes, setQuotaBytes] = useState(20971520);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [wakeMsg, setWakeMsg] = useState('');

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  // Share modal state
  const [shareModalFile, setShareModalFile] = useState(null);
  const [shareRow, setShareRow] = useState(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadDrive = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');

    const [filesRes, usedRes, quotaRes] = await Promise.all([
      supabase
        .from('files')
        .select(
          'id, owner_id, scope, bucket_id, storage_path, file_name, mime_type, size_bytes, index_status, created_at, shares(id, token, active, created_at)'
        )
        .eq('scope', 'drive')
        .eq('owner_id', user.id)
        .order('created_at', { ascending: false }),
      supabase.rpc('get_user_drive_used_bytes', { p_user_id: user.id }),
      supabase.rpc('get_drive_quota_bytes'),
    ]);

    if (filesRes.error) {
      setError(filesRes.error.message || 'Failed to load drive files.');
    } else {
      setFiles(filesRes.data || []);
    }

    if (!usedRes.error && usedRes.data != null) {
      setUsedBytes(Number(usedRes.data));
    }
    if (!quotaRes.error && quotaRes.data != null) {
      setQuotaBytes(Number(quotaRes.data));
    }

    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadDrive();
  }, [loadDrive]);

  async function triggerIndexing(fileId) {
    if (!isPythonApiConfigured() || !session?.access_token) return;
    setWakeMsg('');
    try {
      const result = await indexPdfFile(fileId, session.access_token, setWakeMsg);
      setWakeMsg('');
      if (result.status === 'no_text') {
        setActionMsg(result.message || 'Uploaded PDF has no searchable text (scanned/image PDF).');
      } else if (result.status === 'indexed') {
        setActionMsg(`Indexed ${result.pages_indexed} page(s) for full-text search.`);
      }
      await loadDrive();
    } catch (err) {
      setWakeMsg('');
      setError(`File saved, but PDF indexing failed: ${err.message}`);
      await loadDrive();
    }
  }

  async function handleUpload(e) {
    e.preventDefault();
    if (!selectedFile || !user) return;

    setError('');
    setActionMsg('');
    setWakeMsg('');

    if (selectedFile.size > MAX_FILE_BYTES) {
      setError('Per-file limit is 10 MB. Please choose a smaller file.');
      return;
    }

    if (usedBytes >= quotaBytes) {
      setError('Personal Drive quota reached. Delete an existing file before uploading.');
      return;
    }

    setUploading(true);
    const safeName = sanitizeFileName(selectedFile.name);
    const storagePath = `${user.id}/${Date.now()}_${safeName}`;
    const pdf = isPdfFile(selectedFile);

    try {
      const { error: uploadErr } = await supabase.storage
        .from('drive')
        .upload(storagePath, selectedFile, {
          contentType: selectedFile.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadErr) {
        if (uploadErr.message?.toLowerCase().includes('row-level security')) {
          throw new Error('Upload rejected by server: your Personal Drive storage limit has been reached.');
        }
        throw uploadErr;
      }

      const { data: inserted, error: insErr } = await supabase
        .from('files')
        .insert({
          owner_id: user.id,
          scope: 'drive',
          class_id: null,
          bucket_id: 'drive',
          storage_path: storagePath,
          file_name: selectedFile.name,
          mime_type: selectedFile.type || 'application/octet-stream',
          size_bytes: selectedFile.size,
          index_status: pdf ? 'pending' : 'not_applicable',
        })
        .select('id')
        .single();

      if (insErr) {
        await supabase.storage.from('drive').remove([storagePath]);
        throw insErr;
      }

      setSelectedFile(null);
      e.target.reset();
      setActionMsg(`Uploaded "${selectedFile.name}" to Personal Drive.`);
      await loadDrive();

      if (pdf && inserted?.id && isPythonApiConfigured()) {
        await triggerIndexing(inserted.id);
      }
    } catch (err) {
      setError(err.message || 'Upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(fileRow) {
    setBusyId(fileRow.id);
    setError('');
    try {
      const url = await createSignedDownloadUrl(fileRow.bucket_id, fileRow.storage_path, 60);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message || 'Failed to generate download link.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(fileRow) {
    if (!window.confirm(`Delete "${fileRow.file_name}" permanently (including share links & search index)?`)) {
      return;
    }
    setBusyId(fileRow.id);
    setError('');
    setActionMsg('');
    try {
      await deleteFileWithStorage(fileRow);
      if (shareModalFile?.id === fileRow.id) {
        setShareModalFile(null);
        setShareRow(null);
      }
      setActionMsg(`Deleted "${fileRow.file_name}".`);
      await loadDrive();
    } catch (err) {
      setError(err.message || 'Failed to delete file.');
    } finally {
      setBusyId(null);
    }
  }

  async function openShareModal(fileRow) {
    setShareModalFile(fileRow);
    setCopied(false);
    setError('');

    const existing = Array.isArray(fileRow.shares) ? fileRow.shares[0] : fileRow.shares;
    if (existing) {
      setShareRow(existing);
      return;
    }

    setShareLoading(true);
    const { data, error: createErr } = await supabase
      .from('shares')
      .insert({
        file_id: fileRow.id,
        owner_id: user.id,
        active: true,
      })
      .select('id, file_id, token, active, created_at')
      .single();

    if (createErr) {
      setError(createErr.message || 'Could not create share link.');
      setShareModalFile(null);
    } else {
      setShareRow(data);
      await loadDrive();
    }
    setShareLoading(false);
  }

  async function toggleShareActive() {
    if (!shareRow) return;
    setShareLoading(true);
    setError('');

    const { data, error: updErr } = await supabase
      .from('shares')
      .update({ active: !shareRow.active })
      .eq('id', shareRow.id)
      .select('id, file_id, token, active, created_at')
      .single();

    if (updErr) {
      setError(updErr.message || 'Failed to update share status.');
    } else {
      setShareRow(data);
      await loadDrive();
    }
    setShareLoading(false);
  }

  const shareUrl = shareRow ? `${window.location.origin}/share/${shareRow.token}` : '';
  const usagePct = quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;

  async function handleCopyLink() {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy to clipboard — copy the link manually.');
    }
  }

  return (
    <div className="form-stack">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
              <HardDrive size={20} color="var(--primary)" />
              Personal Drive
            </h2>
            <p className="muted" style={{ margin: '0.2rem 0 0' }}>
              Private storage for your files. Max 10 MB per file.
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadDrive}>
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>

        <div className="subpanel" style={{ marginBottom: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <strong>Storage Used</strong>
            <span className="muted">
              {formatBytes(usedBytes)} / {formatBytes(quotaBytes)} ({usagePct}%)
            </span>
          </div>
          <div className="progress-track" aria-label="Storage usage">
            <div
              className={`progress-fill ${usagePct >= 100 ? 'danger' : ''}`}
              style={{ width: `${usagePct}%` }}
            />
          </div>
        </div>

        {wakeMsg ? <div className="alert alert-info">{wakeMsg}</div> : null}
        {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
        {error ? <div className="alert alert-error">{error}</div> : null}

        <form className="inline-add" onSubmit={handleUpload}>
          <input
            type="file"
            className="input"
            aria-label="Choose file for Personal Drive"
            onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
            required
          />
          <button
            type="submit"
            className="btn btn-primary"
            disabled={uploading || !selectedFile}
          >
            <Upload size={16} />
            {uploading ? 'Uploading...' : 'Upload'}
          </button>
        </form>
      </div>

      <div className="card">
        <div className="card-header">
          <h3 className="card-title">My Files ({files.length})</h3>
        </div>

        {loading ? (
          <LoadingState message="Loading Personal Drive..." />
        ) : error && files.length === 0 ? (
          <ErrorState message={error} onRetry={loadDrive} />
        ) : files.length === 0 ? (
          <EmptyState
            title="Your Personal Drive is empty"
            description="Upload documents or PDFs above. Text-based PDFs are automatically indexed for search."
          />
        ) : (
          <div className="user-list">
            {files.map((f) => {
              const isBusy = busyId === f.id;
              const pdf = isPdfFile(f);
              const existingShare = Array.isArray(f.shares) ? f.shares[0] : f.shares;

              return (
                <div key={f.id} className="user-row">
                  <div className="user-meta">
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <FileText size={16} color="var(--primary)" />
                      <strong>{f.file_name}</strong>
                      {renderIndexBadge(f.index_status)}
                      {existingShare?.active ? (
                        <span className="badge badge-approved">Shared</span>
                      ) : existingShare ? (
                        <span className="badge badge-pending">Share Off</span>
                      ) : null}
                    </div>
                    <span className="muted">
                      {formatBytes(f.size_bytes)} · Uploaded {formatIST(f.created_at)}
                    </span>
                  </div>

                  <div className="user-actions">
                    {pdf && (f.index_status === 'failed' || f.index_status === 'pending') ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => triggerIndexing(f.id)}
                      >
                        Re-index PDF
                      </button>
                    ) : null}

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() => openShareModal(f)}
                    >
                      <QrCode size={14} />
                      Share / QR
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={isBusy}
                      onClick={() => handleDownload(f)}
                    >
                      <Download size={14} />
                      Download
                    </button>

                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={isBusy}
                      onClick={() => handleDelete(f)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {shareModalFile ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Share File"
          onClick={() => setShareModalFile(null)}
        >
          <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <Link2 size={18} color="var(--primary)" />
                Share "{shareModalFile.file_name}"
              </h3>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setShareModalFile(null)}
              >
                Close
              </button>
            </div>

            {shareLoading && !shareRow ? (
              <LoadingState message="Creating share link..." />
            ) : shareRow ? (
              <div className="form-stack" style={{ alignItems: 'center', textAlign: 'center' }}>
                <div
                  style={{
                    padding: '0.9rem',
                    background: '#ffffff',
                    border: '1px solid var(--border)',
                    borderRadius: '10px',
                    opacity: shareRow.active ? 1 : 0.4,
                  }}
                >
                  <QRCodeSVG value={shareUrl} size={180} includeMargin />
                </div>

                <div style={{ width: '100%' }}>
                  <span className={`badge ${shareRow.active ? 'badge-approved' : 'badge-rejected'}`}>
                    {shareRow.active ? 'Link Active' : 'Link Switched Off'}
                  </span>
                </div>

                <div className="inline-add" style={{ width: '100%' }}>
                  <input type="text" className="input" value={shareUrl} readOnly />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyLink}>
                    <Copy size={14} />
                    {copied ? 'Copied!' : 'Copy'}
                  </button>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'center' }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${shareRow.active ? 'btn-danger' : 'btn-success'}`}
                    disabled={shareLoading}
                    onClick={toggleShareActive}
                  >
                    {shareRow.active ? 'Switch Link Off' : 'Switch Link On'}
                  </button>
                </div>

                <p className="muted" style={{ margin: 0 }}>
                  Anyone with this link or QR code can download the file while it is active. Switching it off immediately disables the link.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
