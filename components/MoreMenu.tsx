import React, { useEffect, useRef, useState } from 'react';
import { Check, MoreHorizontal } from 'lucide-react';

export interface MoreMenuItem {
    /** What the item does, as people would say it. */
    label: string;
    icon?: React.ReactNode;
    onSelect: () => void;
    /** A setting that's on or off (shows a tick). */
    checked?: boolean;
    disabled?: boolean;
    /** Name for assistive tech and tests, when it differs from the label. */
    ariaLabel?: string;
    /** A line above this item, to group the menu. */
    separatorBefore?: boolean;
    danger?: boolean;
}

/**
 * The less-used actions behind one "More" button, so the screen shows only
 * what most people need. Closes on a choice, a click outside or Escape.
 */
export const MoreMenu: React.FC<{ items: MoreMenuItem[]; label?: string; align?: 'left' | 'right'; className?: string }> = ({ items, label = 'More actions', align = 'right', className = '' }) => {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        if (!open) return;
        const outside = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
        const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); } };
        document.addEventListener('mousedown', outside);
        document.addEventListener('keydown', key);
        // Focus the first item, so the keyboard can carry on.
        requestAnimationFrame(() => box.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]:not([disabled])')?.focus());
        return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', key); };
    }, [open]);

    const moveFocus = (event: React.KeyboardEvent) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not([disabled])') || [])];
        const at = all.indexOf(document.activeElement as HTMLButtonElement);
        all[(at + (event.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
    };

    const shown = items.filter(Boolean);
    if (!shown.length) return null;
    return (
        <div className={`qi-more ${className}`} ref={box}>
            <button
                ref={trigger}
                type="button"
                className={`qi-more-trigger ${open ? 'is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={label}
                title={label}
                onClick={() => setOpen(value => !value)}
            >
                <MoreHorizontal className="h-4 w-4" aria-hidden />
            </button>
            {open && (
                <div className={`qi-more-menu is-${align}`} role="menu" aria-label={label} onKeyDown={moveFocus}>
                    {shown.map(item => (
                        <React.Fragment key={item.label}>
                            {item.separatorBefore && <div className="qi-more-sep" role="separator" />}
                            <button
                                type="button"
                                role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                                aria-checked={item.checked === undefined ? undefined : item.checked}
                                aria-label={item.ariaLabel}
                                disabled={item.disabled}
                                className={`qi-more-item ${item.danger ? 'is-danger' : ''}`}
                                onClick={() => { setOpen(false); item.onSelect(); }}
                            >
                                <span className="qi-more-icon" aria-hidden>{item.checked === undefined ? item.icon : item.checked ? <Check className="h-3.5 w-3.5" /> : null}</span>
                                <span>{item.label}</span>
                            </button>
                        </React.Fragment>
                    ))}
                </div>
            )}
        </div>
    );
};
