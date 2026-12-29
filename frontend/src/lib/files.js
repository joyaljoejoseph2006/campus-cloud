import { supabase } from './supabase';

export function sanitizeFileName(name) {
  const base = (name || 'file')
    .replace(/[/\\]+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '');
  return base || 'file';
}

export function formatBytes(bytes) {
  if (bytes == null || Number.isNaN(Number(bytes))) return '0 B';
  const num = Number(bytes);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export async function createSignedDownloadUrl(bucket, storagePath, expiresIn = 60) {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(storagePath, expiresIn);

  if (error) throw error;
  return data.signedUrl;
}

/**
 * Deletes the Storage object and the public.files metadata row.
 * Cascading foreign keys automatically delete related file_pages and shares rows.
 */
export async function deleteFileWithStorage(fileRecord) {
  const { error: storageError } = await supabase.storage
    .from(fileRecord.bucket_id)
    .remove([fileRecord.storage_path]);

  if (storageError) {
    throw new Error(storageError.message || 'Failed to delete file from storage.');
  }

  const { error: dbError } = await supabase
    .from('files')
    .delete()
    .eq('id', fileRecord.id);

  if (dbError) {
    throw new Error(dbError.message || 'Failed to delete file metadata.');
  }
}
