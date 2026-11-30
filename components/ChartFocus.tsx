import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';

/**
 * A chart opened full screen to look at it properly: big, with room for
 * labels, and (for a grid of panels) previous/next to step through them.
 * Escape or the close button returns to where you were.
 */
export const ChartFocus: React.FC<{
    title: string;
    subtitle?: React.ReactNode;
    /** A figure shown beside the title, e.g. the panel's total. */
    badge?: React.ReactNode;
    onClose: () => void;
    onPrevious?: () => void;
    onNext?: () => void;
    /** "3 of 8", when stepping through panels. */
    position?: string;
    /** Extra controls in the header (chart / table switch…). */
    tools?: React.ReactNode;
    children: React.ReactNode;
}> = ({ title, subtitle, badge, onClose, onPrevious, onNext, position, tools, children }) => {
    const titleId = useId();
    const closeRef = useRef<HTMLButtonElement>(null);
    const dialogRef = useRef<HTMLDivElement>(null);
    // Latest handlers, so the key listener needn't re-bind on every render.
    const handlers = useRef({ onClose, onPrevious, onNext });
    handlers.current = { onClose, onPrevious, onNext };

    useEffect(() => {
        const before = document.activeElement as HTMLElement | null;
        closeRef.current?.focus();
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') { event.stopPropagation(); handlers.current.onClose(); return; }
            const typing = (event.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]');
            if (typing) return;
            if (event.key === 'ArrowLeft' && handlers.current.onPrevious) { event.preventDefault(); handlers.current.onPrevious(); }
            if (event.key === 'ArrowRight' && handlers.current.onNext) { event.preventDefault(); handlers.current.onNext(); }
            if (event.key === 'Tab' && dialogRef.current) {
                // Keep the keyboard inside the dialog.
                const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), [href], select, input, [tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null);
                if (!focusable.length) return;
                const first = focusable[0]; const last = focusable[focusable.length - 1];
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }
        };
        document.addEventListener('keydown', onKey, true);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey, true);
            document.body.style.overflow = overflow;
            before?.focus?.();
        };
    }, []);

    return createPortal(
        <div className="qi-focus-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
            <div ref={dialogRef} className="qi-focus" role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <header className="qi-focus-head">
                    <div className="qi-focus-titles">
                        <h2 id={titleId} className="qi-focus-title">{title}{badge != null && <span className="qi-focus-badge">{badge}</span>}</h2>
                        {subtitle && <p className="qi-focus-sub">{subtitle}</p>}
                    </div>
                    <div className="qi-focus-actions">
                        {tools}
                        {(onPrevious || onNext) && (
                            <div className="qi-focus-steps">
                                <button type="button" className="qi-focus-btn" onClick={onPrevious} disabled={!onPrevious} aria-label="Previous panel" title="Previous (←)"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
                                {position && <span className="qi-focus-position">{position}</span>}
                                <button type="button" className="qi-focus-btn" onClick={onNext} disabled={!onNext} aria-label="Next panel" title="Next (→)"><ChevronRight className="h-4 w-4" aria-hidden /></button>
                            </div>
                        )}
                        <button ref={closeRef} type="button" className="qi-focus-btn" onClick={onClose} aria-label="Close full screen" title="Close (Esc)"><X className="h-4 w-4" aria-hidden /></button>
                    </div>
                </header>
                <div className="qi-focus-body">{children}</div>
            </div>
        </div>,
        document.body,
    );
};

/** Chart or table, for the full-screen view. */
export const FocusViewSwitch: React.FC<{ view: 'chart' | 'table'; onChange: (view: 'chart' | 'table') => void }> = ({ view, onChange }) => (
    <div className="qi-focus-switch" role="group" aria-label="Show as">
        <button type="button" aria-pressed={view === 'chart'} onClick={() => onChange('chart')}>Chart</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => onChange('table')}>Table</button>
    </div>
);

/** The rows behind a chart, as a plain table. */
export const FocusTable: React.FC<{ rows: Record<string, any>[]; columns: { key: string; label: string; numeric?: boolean }[] }> = ({ rows, columns }) => (
    <div className="qi-focus-table-wrap">
        <table className="qi-focus-table">
            <thead><tr>{columns.map(c => <th key={c.key} className={c.numeric ? 'is-num' : ''}>{c.label}</th>)}</tr></thead>
            <tbody>
                {rows.map((row, i) => (
                    <tr key={i}>{columns.map(c => {
                        const v = row[c.key];
                        return <td key={c.key} className={c.numeric ? 'is-num' : ''}>{c.numeric && Number.isFinite(Number(v)) ? Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 }) : String(v ?? '')}</td>;
                    })}</tr>
                ))}
            </tbody>
        </table>
    </div>
);
