interface SelahSetLogoProps {
  compact?: boolean;
  className?: string;
}

export function SelahSetLogo({ compact = false, className = '' }: SelahSetLogoProps) {
  return (
    <span className={`brand-lockup ${compact ? 'brand-lockup--compact' : ''} ${className}`}>
      <svg
        aria-hidden="true"
        className="brand-mark"
        viewBox="0 0 44 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect x="1" y="1" width="42" height="42" rx="14" className="brand-mark-bg" />
        <path
          d="M25.6 9.5v17.2a5.9 5.9 0 1 1-3.1-5.2V13l12.2-2.7v15.3a5.9 5.9 0 1 1-3.1-5.2V8.6l-6 1.3Z"
          className="brand-note"
        />
        <path d="M10 33.2h5.3" className="brand-pause" />
      </svg>
      <span className="brand-wordmark">
        Selah<span>Set</span>
      </span>
    </span>
  );
}
