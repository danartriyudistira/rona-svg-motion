import { useEffect } from 'react';
import { useEditor } from '../state/store';

export function Toast() {
  const toast = useEditor((s) => s.toast);
  const setToast = useEditor((s) => s.setToast);

  useEffect(() => {
    if (!toast) return;
    if (toast.kind === 'error') return; // errors stay until dismissed
    if (toast.details?.length) return; // lists stay readable until dismissed
    const timer = window.setTimeout(() => {
      // Only clear when this exact toast is still the active one.
      if (useEditor.getState().toast === toast) useEditor.getState().setToast(null);
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!toast) return null;
  return (
    <div className={`toast ${toast.kind}`} role="status">
      <div className="toast-head">
        <span className="toast-icon">{toast.kind === 'success' ? '✓' : toast.kind === 'error' ? '✕' : 'ℹ'}</span>
        <span className="toast-text">{toast.text}</span>
        <button className="toast-close" onClick={() => setToast(null)} title="Dismiss">
          ×
        </button>
      </div>
      {toast.details?.length ? (
        <ul className="toast-details">
          {toast.details.map((d, i) => (
            <li key={i}>{d}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
