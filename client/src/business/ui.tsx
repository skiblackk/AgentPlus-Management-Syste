import { useEffect, useRef, useState, type ReactNode, type SelectHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type ButtonHTMLAttributes } from "react";
import { Loader2, MoreHorizontal, X } from "lucide-react";

export const cls = (...values: (string | false | null | undefined)[]): string => values.filter(Boolean).join(" ");

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "outline" | "ghost" | "danger" | "subtle";
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({ variant = "outline", size = "md", loading, icon, children, className, disabled, ...rest }: ButtonProps) {
  return (
    <button className={cls("bx-btn", `bx-btn-${variant}`, size === "sm" && "bx-btn-sm", className)} disabled={disabled || loading} {...rest}>
      {loading ? <Loader2 size={14} className="bx-spin" /> : icon}
      {children}
    </button>
  );
}

export type ActionMenuItem = { label: string; icon?: ReactNode; onSelect: () => void };

/** A compact menu for secondary page actions, so headers keep one clear primary button. */
export function ActionMenu({ label = "More", items }: { label?: string; items: ActionMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // The menu hangs off the button, which pushes it past a phone's screen edge.
  // Measure it once open and nudge it back inside the viewport.
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return;
    panel.style.removeProperty("translate");
    const rect = panel.getBoundingClientRect();
    const margin = 12;
    const overflowLeft = margin - rect.left;
    const overflowRight = rect.right - (window.innerWidth - margin);
    const shift = overflowLeft > 0 ? overflowLeft : overflowRight > 0 ? -overflowRight : 0;
    // `translate` rather than `transform`: the panel's entrance animation owns transform.
    if (shift !== 0) panel.style.setProperty("translate", `${Math.round(shift)}px 0`);
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div className="bx-menu-wrap" ref={wrapRef}>
      <Button icon={<MoreHorizontal size={15} />} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(current => !current)}>
        {label}
      </Button>
      {open && (
        <div className="bx-dropdown" role="menu" ref={panelRef}>
          {items.map(item => (
            <button
              key={item.label}
              role="menuitem"
              className="bx-dropdown-item"
              onClick={() => { setOpen(false); item.onSelect(); }}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function IconButton({ label, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button className={cls("bx-icon-btn", className)} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className,
  flush,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={cls("bx-card", className)}>
      {(title || actions) && (
        <header className="bx-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="bx-card-actions">{actions}</div>}
        </header>
      )}
      <div className={flush ? "bx-card-body flush" : "bx-card-body"}>{children}</div>
    </section>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cls("bx-field", className)}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cls("bx-input", props.className)} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cls("bx-input bx-select", props.className)} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cls("bx-input bx-textarea", props.className)} />;
}

const TONES: Record<string, string> = {
  green: "bx-badge-green",
  amber: "bx-badge-amber",
  red: "bx-badge-red",
  blue: "bx-badge-blue",
  violet: "bx-badge-violet",
  slate: "bx-badge-slate",
};

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return <span className={cls("bx-badge", TONES[tone] ?? TONES.slate)}>{children}</span>;
}

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  lead: "slate",
  prospect: "violet",
  active: "green",
  previous: "slate",
  inactive: "slate",
  draft: "slate",
  sent: "blue",
  partial: "amber",
  paid: "green",
  overdue: "red",
  void: "slate",
  quotation_sent: "violet",
  awaiting_deposit: "amber",
  in_progress: "blue",
  under_review: "violet",
  completed: "green",
  delivered: "green",
  on_hold: "amber",
  cancelled: "red",
  received: "green",
  pending: "amber",
  refunded: "violet",
  one_time: "slate",
  recurring: "blue",
  maintenance: "violet",
  owner: "violet",
  admin: "blue",
  finance: "green",
  project_manager: "amber",
  staff: "slate",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "slate"}>{label ?? status.replace(/_/g, " ")}</Badge>;
}

export function Empty({ icon, title, description, action }: { icon?: ReactNode; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="bx-empty">
      {icon && <div className="bx-empty-icon">{icon}</div>}
      <b>{title}</b>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="bx-loading">
      <Loader2 size={16} className="bx-spin" /> {label}
    </div>
  );
}

export function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", handler);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  return (
    <div className="bx-scrim" onMouseDown={event => event.target === event.currentTarget && onClose()}>
      <div className={wide ? "bx-modal wide" : "bx-modal"} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </header>
        <div className="bx-modal-body">{children}</div>
        {footer && <footer className="bx-modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function PageHeader({ eyebrow, title, description, actions }: { eyebrow?: string; title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="bx-page-head">
      <div>
        {eyebrow && <span className="bx-eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="bx-page-actions">{actions}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, items, onChange }: { value: T; items: { value: T; label: string; count?: number }[]; onChange: (next: T) => void }) {
  return (
    <div className="bx-tabs" role="tablist">
      {items.map(item => (
        <button
          key={item.value}
          role="tab"
          aria-selected={item.value === value}
          className={cls("bx-tab", item.value === value && "active")}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {item.count !== undefined && <span>{item.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return (
    <div className="bx-progress" aria-label={`${value}% complete`}>
      <i style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
    </div>
  );
}
