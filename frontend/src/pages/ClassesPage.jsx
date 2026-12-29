import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ClipboardCheck, Download, FileText, Radio, RefreshCw, Trash2, Upload } from 'lucide-react';
import { AssignmentsSection } from '../components/AssignmentsSection';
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

function isPdfNote(fileOrRow) {
  const mime = (fileOrRow?.type || fileOrRow?.mime_type || '').toLowerCase();
  const name = (fileOrRow?.name || fileOrRow?.file_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function renderNoteIndexBadge(status) {
  if (status === 'indexed') return <span className="badge badge-approved">PDF Indexed</span>;
  if (status === 'no_text') return <span className="badge badge-pending">No searchable text</span>;
  if (status === 'pending') return <span className="badge badge-role">Indexing...</span>;
  if (status === 'failed') return <span className="badge badge-rejected">Index failed</span>;
  return null;
}

export function ClassesPage() {
  const { user, profile, session } = useAuth();
  const [classes, setClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [classSubTab, setClassSubTab] = useState('notes');
  const [myMemberRole, setMyMemberRole] = useState(null);
  const [notes, setNotes] = useState([]);

  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [wakeMsg, setWakeMsg] = useState('');

  // Teacher upload state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteFile, setNoteFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    setError('');

    const { data, error: clsErr } = await supabase
      .from('classes')
      .select('id, name, code, description, created_at')
      .order('code', { ascending: true });

    if (clsErr) {
      setError(clsErr.message || 'Failed to load your classes.');
    } else {
      const list = data || [];
      setClasses(list);
      setSelectedClassId((prev) =>
        prev && list.some((c) => c.id === prev) ? prev : list[0]?.id || ''
      );
    }
    setLoadingClasses(false);
  }, []);

  const loadClassDetails = useCallback(
    async (classId) => {
      if (!classId || !user) {
        setNotes([]);
        setMyMemberRole(null);
        return;
      }

      setLoadingNotes(true);
      setError('');

      const [membershipRes, notesRes] = await Promise.all([
        supabase
          .from('class_members')
          .select('member_role')
          .eq('class_id', classId)
          .eq('user_id', user.id)
          .maybeSingle(),
        supabase
          .from('files')
          .select(
            'id, owner_id, scope, class_id, bucket_id, storage_path, file_name, mime_type, size_bytes, title, index_status, created_at, profiles:owner_id(full_name)'
          )
          .eq('scope', 'note')
          .eq('class_id', classId)
          .order('created_at', { ascending: false }),
      ]);

      if (membershipRes.error) {
        setError(membershipRes.error.message || 'Failed to check class membership.');
      } else {
        setMyMemberRole(membershipRes.data?.member_role || null);
      }

      if (notesRes.error) {
        setError(notesRes.error.message || 'Failed to load class notes.');
      } else {
        setNotes(notesRes.data || []);
      }

      setLoadingNotes(false);
    },
    [user]
  );

  useEffect(() => {
    loadClasses();
  }, [loadClasses]);

  useEffect(() => {
    loadClassDetails(selectedClassId);
  }, [selectedClassId, loadClassDetails]);

  // Live Realtime updates when teachers add or remove notes in the selected class
  useEffect(() => {
    if (!selectedClassId) return undefined;

    const channel = supabase
      .channel(`class-notes-${selectedClassId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'files',
          filter: `class_id=eq.${selectedClassId}`,
        },
        () => {
          loadClassDetails(selectedClassId);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [selectedClassId, loadClassDetails]);

  async function triggerNoteIndexing(fileId) {
    if (!isPythonApiConfigured() || !session?.access_token) return;
    setWakeMsg('');
    try {
      const res = await indexPdfFile(fileId, session.access_token, setWakeMsg);
      setWakeMsg('');
      if (res.status === 'no_text') {
        setActionMsg(res.message || 'Uploaded PDF has no searchable text.');
      } else if (res.status === 'indexed') {
        setActionMsg(`Indexed ${res.pages_indexed} page(s) for PDF search.`);
      }
      await loadClassDetails(selectedClassId);
    } catch (err) {
      setWakeMsg('');
      setError(`Note uploaded, but PDF indexing failed: ${err.message}`);
      await loadClassDetails(selectedClassId);
    }
  }

  async function handleUploadNote(e) {
    e.preventDefault();
    if (!noteFile || !selectedClassId) return;

    setError('');
    setActionMsg('');
    setWakeMsg('');
    setUploading(true);

    const safeName = sanitizeFileName(noteFile.name);
    const storagePath = `${selectedClassId}/${Date.now()}_${safeName}`;
    const pdf = isPdfNote(noteFile);

    try {
      const { error: uploadErr } = await supabase.storage
        .from('notes')
        .upload(storagePath, noteFile, {
          contentType: noteFile.type || 'application/octet-stream',
          upsert: false,
        });

      if (uploadErr) throw uploadErr;

      const { data: inserted, error: insertErr } = await supabase
        .from('files')
        .insert({
          owner_id: user.id,
          scope: 'note',
          class_id: selectedClassId,
          bucket_id: 'notes',
          storage_path: storagePath,
          file_name: noteFile.name,
          mime_type: noteFile.type || 'application/octet-stream',
          size_bytes: noteFile.size,
          title: noteTitle.trim() || null,
          index_status: pdf ? 'pending' : 'not_applicable',
        })
        .select('id')
        .single();

      if (insertErr) {
        // Roll back storage upload if metadata insert fails
        await supabase.storage.from('notes').remove([storagePath]);
        throw insertErr;
      }

      setNoteTitle('');
      setNoteFile(null);
      e.target.reset();
      setActionMsg(`Uploaded "${noteFile.name}".`);
      await loadClassDetails(selectedClassId);

      if (pdf && inserted?.id && isPythonApiConfigured()) {
        await triggerNoteIndexing(inserted.id);
      }
    } catch (err) {
      setError(err.message || 'Failed to upload note.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownload(note) {
    setBusyId(note.id);
    setError('');
    try {
      const url = await createSignedDownloadUrl(note.bucket_id, note.storage_path, 60);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.message || 'Could not generate download link.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteNote(note) {
    if (!window.confirm(`Delete note "${note.title || note.file_name}"?`)) return;
    setBusyId(note.id);
    setError('');
    setActionMsg('');

    try {
      await deleteFileWithStorage(note);
      setNotes((prev) => prev.filter((n) => n.id !== note.id));
      setActionMsg(`Deleted "${note.title || note.file_name}".`);
    } catch (err) {
      setError(err.message || 'Failed to delete note.');
    } finally {
      setBusyId(null);
    }
  }

  const selectedClass = classes.find((c) => c.id === selectedClassId) || null;
  const canUploadNotes =
    myMemberRole === 'teacher' && (profile?.role === 'teacher' || profile?.role === 'administrator');

  if (loadingClasses) {
    return (
      <div className="card">
        <LoadingState message="Loading your classes..." />
      </div>
    );
  }

  if (error && classes.length === 0) {
    return (
      <div className="card">
        <ErrorState message={error} onRetry={loadClasses} />
      </div>
    );
  }

  if (classes.length === 0) {
    return (
      <div className="card">
        <EmptyState
          title="No classes assigned yet"
          description="Ask your department admin to enroll you in a class."
        />
      </div>
    );
  }

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">Class Spaces</h2>
          <p className="muted" style={{ margin: '0.2rem 0 0' }}>
            View shared class notes and materials in real time.
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span className="badge badge-approved" style={{ gap: '0.3rem' }}>
            <Radio size={12} />
            Live
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => loadClassDetails(selectedClassId)}
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>
      </div>

      {wakeMsg ? <div className="alert alert-info">{wakeMsg}</div> : null}
      {actionMsg ? <div className="alert alert-success">{actionMsg}</div> : null}
      {error ? <div className="alert alert-error">{error}</div> : null}

      <div className="class-layout">
        <div className="class-sidebar">
          {classes.map((cls) => (
            <button
              key={cls.id}
              type="button"
              className={`class-item ${cls.id === selectedClassId ? 'active' : ''}`}
              onClick={() => setSelectedClassId(cls.id)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <BookOpen size={15} />
                <strong>{cls.code}</strong>
              </div>
              <span className="muted" style={{ color: 'inherit', opacity: 0.85 }}>
                {cls.name}
              </span>
            </button>
          ))}
        </div>

        <div className="class-detail">
          {selectedClass ? (
            <>
              <div style={{ marginBottom: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <h3 className="card-title">
                    {selectedClass.code} — {selectedClass.name}
                  </h3>
                  {myMemberRole ? (
                    <span className="badge badge-role">{myMemberRole}</span>
                  ) : profile?.role === 'administrator' ? (
                    <span className="badge badge-role">Admin view</span>
                  ) : null}
                </div>
                {selectedClass.description ? (
                  <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                    {selectedClass.description}
                  </p>
                ) : null}

                <div className="pill-group" style={{ marginTop: '0.75rem' }}>
                  <button
                    type="button"
                    className={`pill ${classSubTab === 'notes' ? 'active' : ''}`}
                    onClick={() => setClassSubTab('notes')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <FileText size={14} />
                    Class Notes
                  </button>
                  <button
                    type="button"
                    className={`pill ${classSubTab === 'assignments' ? 'active' : ''}`}
                    onClick={() => setClassSubTab('assignments')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                  >
                    <ClipboardCheck size={14} />
                    Assignments
                  </button>
                </div>
              </div>

              {classSubTab === 'assignments' ? (
                <AssignmentsSection
                  classId={selectedClass.id}
                  isClassTeacher={canUploadNotes}
                  isClassStudent={myMemberRole === 'student'}
                />
              ) : (
                <>
                  {canUploadNotes ? (
                <form className="subpanel form-stack" onSubmit={handleUploadNote} style={{ marginBottom: '1rem' }}>
                  <strong>Upload Class Note</strong>
                  <div className="field">
                    <label htmlFor="note-title">Title (Optional)</label>
                    <input
                      id="note-title"
                      type="text"
                      className="input"
                      placeholder="e.g. Unit 2 - Virtualization Slides"
                      value={noteTitle}
                      onChange={(e) => setNoteTitle(e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="note-file">File (Max 25 MB)</label>
                    <input
                      id="note-file"
                      type="file"
                      className="input"
                      onChange={(e) => setNoteFile(e.target.files?.[0] || null)}
                      required
                    />
                  </div>
                  <div>
                    <button type="submit" className="btn btn-primary btn-sm" disabled={uploading || !noteFile}>
                      <Upload size={14} />
                      {uploading ? 'Uploading...' : 'Upload Note'}
                    </button>
                  </div>
                </form>
              ) : null}

              <h4 style={{ margin: '0 0 0.65rem', fontSize: '0.98rem' }}>
                Class Notes ({notes.length})
              </h4>

              {loadingNotes ? (
                <LoadingState message="Loading notes..." />
              ) : notes.length === 0 ? (
                <EmptyState
                  title="No notes shared yet"
                  description={
                    canUploadNotes
                      ? 'Use the form above to upload your first note for this class.'
                      : 'Notes uploaded by your teacher will appear here automatically.'
                  }
                />
              ) : (
                <div className="user-list">
                  {notes.map((note) => {
                    const canDelete = note.owner_id === user?.id || profile?.role === 'administrator';
                    const isBusy = busyId === note.id;

                    return (
                      <div key={note.id} className="user-row">
                        <div className="user-meta">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                            <FileText size={16} color="var(--primary)" />
                            <strong>{note.title || note.file_name}</strong>
                            {renderNoteIndexBadge(note.index_status)}
                          </div>
                          <span className="muted">
                            {note.title ? `${note.file_name} · ` : ''}
                            {formatBytes(note.size_bytes)} · By {note.profiles?.full_name || 'Teacher'} ·{' '}
                            {formatIST(note.created_at)}
                          </span>
                        </div>

                        <div className="user-actions">
                          {canUploadNotes &&
                          isPdfNote(note) &&
                          (note.index_status === 'failed' || note.index_status === 'pending') ? (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => triggerNoteIndexing(note.id)}
                            >
                              Re-index PDF
                            </button>
                          ) : null}

                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isBusy}
                            onClick={() => handleDownload(note)}
                          >
                            <Download size={14} />
                            Download
                          </button>

                          {canDelete ? (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={isBusy}
                              onClick={() => handleDeleteNote(note)}
                            >
                              <Trash2 size={14} />
                              Delete
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
