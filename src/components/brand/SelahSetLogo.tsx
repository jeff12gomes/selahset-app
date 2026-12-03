interface SelahSetLogoProps {
  variant?: 'full' | 'icon';
  className?: string;
}

function LogoSymbol() {
  return (
    <svg
      aria-hidden="true"
      className="brand-mark"
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M7 34v16M17 25v25M27 37v13" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
      <path d="M46 10v34a7 7 0 1 1-4-6.3V14l16-4v30a7 7 0 1 1-4-6.3V7l-8 3Z" fill="currentColor" />
    </svg>
  );
}

export function SelahSetLogo({ variant = 'full', className = '' }: SelahSetLogoProps) {
  return (
    <span className={`brand-lockup ${variant === 'icon' ? 'brand-lockup--icon' : ''} ${className}`}>
      <LogoSymbol />
      {variant === 'full' && (
        <span className="brand-wordmark">
          Selah<span>Set</span>
        </span>
      )}
    </span>
  );
}
