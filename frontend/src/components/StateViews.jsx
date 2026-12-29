import { AlertCircle, Inbox } from 'lucide-react';

export function LoadingState({ message = 'Loading...' }) {
  return (
    <div className="state-box" role="status" aria-live="polite">
      <div className="spinner" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({ title = 'Nothing here yet', description = '' }) {
  return (
    <div className="state-box">
      <Inbox size={28} strokeWidth={1.75} />
      <strong>{title}</strong>
      {description ? <span className="muted">{description}</span> : null}
    </div>
  );
}

export function ErrorState({ message = 'Something went wrong.', onRetry }) {
  return (
    <div className="state-box" role="alert">
      <AlertCircle size={28} color="#b91c1c" />
      <strong style={{ color: '#b91c1c' }}>{message}</strong>
      {onRetry ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}
