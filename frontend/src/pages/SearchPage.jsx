import { Fragment, useState } from 'react';
import { Download, FileSearch, Search } from 'lucide-react';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { useAuth } from '../hooks/useAuth';
import { createSignedDownloadUrl } from '../lib/files';
import { supabase } from '../lib/supabase';

function HighlightedSnippet({ text }) {
  if (!text) return null;
  const parts = text.split(/(\[\[HL\]\].*?\[\[\/HL\]\])/g);
  return (
    <span>
      {parts.map((part, idx) => {
        if (part.startsWith('[[HL]]') && part.endsWith('[[/HL]]')) {
          return (
            <mark key={idx} className="search-mark">
              {part.slice(6, -7)}
            </mark>
          );
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}

export function SearchPage() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'administrator';
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSearch(e) {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    setLoading(true);
    setError('');
    setHasSearched(true);

    const { data, error: rpcErr } = await supabase.rpc('search_file_pages', {
      search_query: trimmed,
      max_results: 30,
    });

    if (rpcErr) {
      setError(rpcErr.message || 'Search failed.');
      setResults([]);
    } else {
      setResults(data || []);
    }

    setLoading(false);
  }

  async function handleOpenFile(row) {
    setError('');
    try {
      const url = await createSignedDownloadUrl(row.bucket_id, row.storage_path, 60);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message || 'Could not open file.');
    }
  }

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
            <FileSearch size={20} color="var(--primary)" />
            Search Inside PDFs
          </h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            {isAdmin
              ? 'Administrator oversight: full-text search across all indexed class notes and Drive PDFs.'
              : 'Full-text search across your Personal Drive PDFs and class notes you belong to.'}
          </p>
        </div>
        {isAdmin ? <span className="badge badge-role">Admin Oversight</span> : null}
      </div>

      <form className="inline-add" onSubmit={handleSearch} style={{ marginBottom: '1rem' }}>
        <input
          type="search"
          className="input"
          placeholder='Search words or phrases (e.g. virtualization OR "docker compose")...'
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          required
        />
        <button type="submit" className="btn btn-primary" disabled={loading || !query.trim()}>
          <Search size={16} />
          {loading ? 'Searching...' : 'Search'}
        </button>
      </form>

      {error ? <ErrorState message={error} /> : null}

      {loading ? (
        <LoadingState message="Searching indexed PDF pages..." />
      ) : !hasSearched ? (
        <EmptyState
          title="Enter keywords to search"
          description="Only text-based PDFs in your Drive or enrolled classes are searched."
        />
      ) : results.length === 0 ? (
        <EmptyState
          title="No matches found"
          description="Try different keywords. Note: scanned/image-only PDFs do not have searchable text."
        />
      ) : (
        <div className="user-list">
          {results.map((r) => (
            <div key={`${r.file_id}-${r.page_number}`} className="user-row">
              <div className="user-meta" style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  <strong>{r.title || r.file_name}</strong>
                  <span className="badge badge-role">Page {r.page_number}</span>
                  <span className="badge badge-approved">
                    {r.scope === 'drive' ? 'Personal Drive' : `${r.class_code || 'Class'} Note`}
                  </span>
                </div>
                {r.title ? <span className="muted">{r.file_name}</span> : null}
                <p style={{ margin: '0.35rem 0 0', fontSize: '0.9rem' }}>
                  <HighlightedSnippet text={r.snippet} />
                </p>
              </div>

              <div className="user-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => handleOpenFile(r)}
                >
                  <Download size={14} />
                  Open PDF
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
