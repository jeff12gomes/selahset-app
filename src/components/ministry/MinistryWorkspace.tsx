import { FormEvent, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, LogOut, Users } from 'lucide-react';
import { SelahSetLogo } from '../brand/SelahSetLogo';
import { useAuth, type UserProfile } from '../../contexts/AuthContext';

interface MinistryWorkspaceProps {
  mode: 'setup' | 'ministry';
  profile: UserProfile;
  onOpenLibrary?: () => void;
}

export function MinistryWorkspace({
  mode,
  profile,
  onOpenLibrary,
}: MinistryWorkspaceProps) {
  const { error, clearError, createChurch, joinChurch, signOutUser } = useAuth();
  const [step, setStep] = useState<'options' | 'create' | 'join'>('options');
  const [churchName, setChurchName] = useState('');
  const [code, setCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    clearError();
    await createChurch(churchName);
    setIsSubmitting(false);
  }

  async function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    clearError();
    await joinChurch(code);
    setIsSubmitting(false);
  }

  return (
    <main className="ministry-page">
      <header className="ministry-header">
        <SelahSetLogo />
        <div className="ministry-header-actions">
          {mode === 'ministry' && onOpenLibrary && (
            <button className="text-button" onClick={onOpenLibrary}>
              Abrir hinário
            </button>
          )}
          <button className="account-button" onClick={() => void signOutUser()}>
            <LogOut size={16} /> Sair
          </button>
        </div>
      </header>

      {error && (
        <div className="auth-error-banner" role="alert">
          <span>{error}</span>
          <button className="text-button" onClick={clearError} aria-label="Fechar mensagem">
            Fechar
          </button>
        </div>
      )}

      <section className="ministry-content">
        {mode === 'setup' ? (
          <div className="ministry-card">
            <span className="eyebrow">SELAHSET · MINISTÉRIOS</span>
            {step === 'options' ? (
              <>
                <h1>Vamos organizar seu ministério?</h1>
                <p>Crie um espaço para sua equipe ou entre em um ministério com um código de convite.</p>
                <div className="ministry-options">
                  <button className="ministry-option" onClick={() => setStep('create')}>
                    <span className="ministry-option-icon"><Building2 size={20} /></span>
                    <span><strong>Criar Novo Ministério/Igreja</strong><small>Comece um espaço para sua equipe</small></span>
                    <ArrowRight size={17} />
                  </button>
                  <button className="ministry-option" onClick={() => setStep('join')}>
                    <span className="ministry-option-icon"><Users size={20} /></span>
                    <span><strong>Entrar com Código de Convite</strong><small>Conecte-se a um ministério existente</small></span>
                    <ArrowRight size={17} />
                  </button>
                </div>
              </>
            ) : (
              <>
                <button className="back-button" onClick={() => { setStep('options'); clearError(); }}>
                  <ArrowLeft size={16} /> Voltar
                </button>
                <h1>{step === 'create' ? 'Criar ministério' : 'Entrar com convite'}</h1>
                <p>
                  {step === 'create'
                    ? 'Defina o nome do ministério ou igreja para criar seu espaço.'
                    : 'Digite o código recebido de alguém do ministério.'}
                </p>
                {step === 'create' ? (
                  <form className="auth-form ministry-form" onSubmit={handleCreate}>
                    <label>
                      Nome do ministério ou igreja
                      <input
                        autoFocus
                        required
                        maxLength={100}
                        value={churchName}
                        onChange={(event) => setChurchName(event.target.value)}
                        placeholder="Ex.: Ministério de Louvor"
                      />
                    </label>
                    <button className="primary-button auth-submit" disabled={isSubmitting}>
                      {isSubmitting ? 'Criando...' : 'Criar ministério'}
                    </button>
                  </form>
                ) : (
                  <form className="auth-form ministry-form" onSubmit={handleJoin}>
                    <label>
                      Código de convite
                      <input
                        autoFocus
                        required
                        maxLength={16}
                        value={code}
                        onChange={(event) => setCode(event.target.value)}
                        placeholder="Ex.: AB12CD34"
                      />
                    </label>
                    <button className="primary-button auth-submit" disabled={isSubmitting}>
                      {isSubmitting ? 'Entrando...' : 'Entrar no ministério'}
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="ministry-card">
            <span className="eyebrow">ÁREA DO MINISTÉRIO</span>
            <h1>{profile.churchName ?? 'Seu ministério'}</h1>
            <p>Seu acesso ao espaço do ministério está ativo.</p>
            <div className="ministry-summary">
              <span><Building2 size={18} /> Ministério vinculado</span>
              <strong>{profile.churchName ?? `ID ${profile.churchId}`}</strong>
            </div>
            {profile.churchRole === 'owner' && profile.inviteCode && (
              <div className="invite-code-card">
                <span>Compartilhe este código para convidar sua equipe</span>
                <strong>{profile.inviteCode}</strong>
              </div>
            )}
            {onOpenLibrary && (
              <button className="primary-button onboarding-cta" onClick={onOpenLibrary}>
                Abrir hinário <ArrowRight size={17} />
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
