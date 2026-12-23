// A bottom sheet for phones: tap its header to expand or collapse, or pull it
// up/down by its handle.

import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';

/** A sheet along the bottom of the plan; tap its header to expand or collapse. */
export function PhoneSheet({ title, open, setOpen, onClose, children, fixed = false }: { title: string; open: boolean; setOpen: (o: boolean) => void; onClose: () => void; children: ComponentChildren; /** Always open: no expand or collapse. */ fixed?: boolean }) {
  // Pull the sheet by its handle: up to open it, down to fold it away (or close it, when it's already folded).
  const from = useRef<number | null>(null);
  const pulled = useRef(false);
  const [pull, setPull] = useState(0);
  return (
    <section class={`phone-sheet ${open ? 'open' : ''}`} aria-label={title} style={pull > 0 ? { transform: `translateY(${pull}px)` } : undefined}>
      <header
        class="phone-sheet-head"
        onPointerDown={(e) => {
          from.current = e.clientY;
          pulled.current = false;
        }}
        onPointerMove={(e) => {
          if (from.current === null) return;
          const dy = e.clientY - from.current;
          if (Math.abs(dy) > 6) pulled.current = true;
          setPull(Math.max(0, Math.min(dy, 240)));
        }}
        onPointerUp={(e) => {
          const dy = from.current === null ? 0 : e.clientY - from.current;
          from.current = null;
          setPull(0);
          if (dy > 60) open && !fixed ? setOpen(false) : onClose();
          else if (dy < -40 && !open && !fixed) setOpen(true);
        }}
        onPointerCancel={() => {
          from.current = null;
          setPull(0);
        }}
        onClickCapture={(e) => {
          // A pull isn't a tap on the title.
          if (pulled.current) {
            e.stopPropagation();
            pulled.current = false;
          }
        }}
      >
        <button type="button" class="phone-sheet-toggle" aria-expanded={fixed ? undefined : open} disabled={fixed} onClick={() => setOpen(!open)}>
          <span class="phone-sheet-grip" aria-hidden="true" />
          <span class="phone-sheet-title">{title}</span>
          {!fixed && <span class="muted small">{open ? 'Hide details' : 'Details'}</span>}
        </button>
        <button type="button" class="icon-btn" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </header>
      {open && <div class="phone-sheet-body">{children}</div>}
    </section>
  );
}
