import { SelahSetLogo } from './SelahSetLogo';

export function SplashScreen() {
  return (
    <div className="splash-screen" role="status" aria-label="Carregando SelahSet">
      <div className="splash-content">
        <SelahSetLogo />
        <span className="splash-loader" />
      </div>
    </div>
  );
}
