import { FormEvent, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  getAdditionalUserInfo,
} from 'firebase/auth';
import { X } from 'lucide-react';
import { auth, isFirebaseConfigured } from '../../lib/firebaseAuth';
import { SelahSetLogo } from '../brand/SelahSetLogo';

interface LoginDialogProps {
  onClose: () => void;
  startInRegistration?: boolean;
  inviteName?: string;
  onAuthenticated?: (isNewUser: boolean) => void;
}

export function LoginDialog({
  onClose,
  startInRegistration = false,
  inviteName,
  onAuthenticated,
}: LoginDialogProps) {
  const [isRegistering, setIsRegistering] = useState(startInRegistration);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');

    if (!isFirebaseConfigured) {
      setMessage('Configure as variáveis VITE_FIREBASE_* para ativar o acesso.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (isRegistering) {
        await createUserWithEmailAndPassword(auth, email, password);
      } else {
        await signInWithEmailAndPassword(auth, email, password);
      }
      onAuthenticated?.(isRegistering);
      onClose();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível concluir o acesso. Tente novamente.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handlePasswordReset() {
    if (!email.trim()) {
      setMessage('Informe seu e-mail para receber o link de redefinição.');
      return;
    }
    if (!isFirebaseConfigured) {
      setMessage('Configure as variáveis VITE_FIREBASE_* para ativar o acesso.');
      return;
    }

    try {
      await sendPasswordResetEmail(auth, email);
      setMessage('Enviamos um link de redefinição para seu e-mail.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível enviar o link.');
    }
  }

  async function handleGoogleSignIn() {
    if (!isFirebaseConfigured) {
      setMessage('Configure as variáveis VITE_FIREBASE_* para ativar o acesso.');
      return;
    }

    setMessage('');
    setIsSubmitting(true);
    try {
      const credential = await signInWithPopup(auth, new GoogleAuthProvider());
      onAuthenticated?.(getAdditionalUserInfo(credential)?.isNewUser ?? false);
      onClose();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Não foi possível entrar com Google. Tente novamente.',
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="dialog-card auth-dialog" role="dialog" aria-modal="true" aria-labelledby="login-title">
        <button className="icon-button dialog-close" onClick={onClose} aria-label="Fechar">
          <X size={19} />
        </button>
        <SelahSetLogo />
        <div className="dialog-heading">
          <span className="eyebrow">SEU MINISTÉRIO, EM HARMONIA</span>
          <h2 id="login-title">{isRegistering ? 'Crie sua conta' : 'Bem-vindo de volta'}</h2>
          <p>Entre para preparar e organizar seus momentos de louvor.</p>
        </div>
        {isRegistering && inviteName && (
          <div className="invite-registration-banner">
            CADASTRO NO {inviteName.toLocaleUpperCase('pt-BR')}
          </div>
        )}
        <form className="auth-form" onSubmit={handleSubmit}>
          <label>
            E-mail
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="voce@igreja.com"
            />
          </label>
          <label>
            Senha
            <input
              type="password"
              autoComplete={isRegistering ? 'new-password' : 'current-password'}
              minLength={6}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Mínimo de 6 caracteres"
            />
          </label>
          {message && <p className="form-message" role="status">{message}</p>}
          <button className="primary-button auth-submit" disabled={isSubmitting}>
            {isSubmitting ? 'Aguarde...' : isRegistering ? 'Criar conta' : 'Entrar'}
          </button>
        </form>
        <button
          className="google-sign-in"
          onClick={() => void handleGoogleSignIn()}
          disabled={isSubmitting}
        >
          <span className="google-mark" aria-hidden="true">G</span>
          Continuar com Google
        </button>
        {!isRegistering && (
          <button className="text-button reset-password" onClick={handlePasswordReset}>
            Esqueci minha senha
          </button>
        )}
        <p className="auth-switch">
          {isRegistering ? 'Já tem uma conta?' : 'Ainda não tem uma conta?'}{' '}
          <button className="text-button" onClick={() => { setIsRegistering(!isRegistering); setMessage(''); }}>
            {isRegistering ? 'Entrar' : 'Criar conta'}
          </button>
        </p>
      </section>
    </div>
  );
}
