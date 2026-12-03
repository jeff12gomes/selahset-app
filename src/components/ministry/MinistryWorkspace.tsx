import { useCallback, useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  AudioLines,
  CalendarDays,
  ChevronDown,
  CircleUserRound,
  Home,
  LogOut,
  Menu,
  MessageSquareText,
  Music2,
  Users,
  X,
} from 'lucide-react';
import { SelahSetLogo } from '../brand/SelahSetLogo';
import { db } from '../../lib/firebase';
import { useAuth, type UserProfile } from '../../contexts/AuthContext';
import { MinistryHomePage } from '../../pages/ministry/MinistryHomePage';
import { MessagesPage } from '../../pages/ministry/MessagesPage';
import { MinistrySettingsPage } from '../../pages/ministry/MinistrySettingsPage';
import { RepertoirePage } from '../../pages/ministry/RepertoirePage';
import { ScheduleOverviewPage } from '../../pages/ministry/ScheduleOverviewPage';
import { SchedulesPage } from '../../pages/ministry/SchedulesPage';
import { UnavailabilityPage } from '../../pages/ministry/UnavailabilityPage';

type MinistryPage =
  | 'home'
  | 'schedules'
  | 'overview'
  | 'availability'
  | 'repertoire'
  | 'messages'
  | 'ministry';
type MainNavigationPage = Exclude<MinistryPage, 'overview' | 'availability'>;
type Shortcut = 'availability' | 'panorama' | 'birthdays' | 'metronome';
type Theme = 'light' | 'dark' | 'contrast';

const navigation: Array<{
  id: MainNavigationPage;
  label: string;
  icon: typeof Home;
  description: string;
}> = [
  { id: 'home', label: 'Início', icon: Home, description: 'Painel inicial do ministério' },
  { id: 'schedules', label: 'Escalas', icon: CalendarDays, description: 'Organize e acompanhe as escalas' },
  { id: 'repertoire', label: 'Repertório', icon: Music2, description: 'Gerencie o repertório do ministério' },
  { id: 'messages', label: 'Mensagens', icon: MessageSquareText, description: 'Comunicação da equipe' },
  { id: 'ministry', label: 'Ministério', icon: Users, description: 'Membros e configurações do ministério' },
];

const shortcuts: Array<{ id: Shortcut; label: string }> = [
  { id: 'availability', label: 'Indisponibilidades' },
  { id: 'panorama', label: 'Panorama de escalas' },
  { id: 'birthdays', label: 'Aniversariantes' },
  { id: 'metronome', label: 'Metrônomo' },
];

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toLocaleUpperCase('pt-BR');
}

function readTheme(): Theme {
  const savedTheme = localStorage.getItem('selahset-theme');
  return savedTheme === 'light' || savedTheme === 'contrast' ? savedTheme : 'dark';
}

function messageReadKey(uid: string, churchId: string) {
  return `selahset-messages-last-read:${uid}:${churchId}`;
}

function messageTimestamp(value: unknown) {
  if (value instanceof Date) return value.getTime();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    const date = value.toDate();
    return date instanceof Date ? date.getTime() : 0;
  }
  return 0;
}

interface MinistryWorkspaceProps {
  mode?: 'setup' | 'ministry';
  profile: UserProfile;
  onOpenLibrary?: () => void;
}

export function MinistryWorkspace({ mode = 'ministry', profile, onOpenLibrary }: MinistryWorkspaceProps) {
  const {
    user,
    ministries,
    activeChurchId,
    error,
    clearError,
    createChurch,
    joinChurch,
    selectMinistry,
    updateMinistryCache,
    signOutUser,
  } = useAuth();
  const [activePage, setActivePage] = useState<MinistryPage>('home');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [metronomeOpen, setMetronomeOpen] = useState(false);
  const [bpm, setBpm] = useState(90);
  const [isPlaying, setIsPlaying] = useState(false);
  const [addingMinistry, setAddingMinistry] = useState(false);
  const [quickAction, setQuickAction] = useState<
    'availability' | 'schedules' | 'birthdays' | null
  >(null);
  const [quickActionRequest, setQuickActionRequest] = useState(0);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [churchName, setChurchName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [hasUnreadMessages, setHasUnreadMessages] = useState(false);
  const [messageUnreadError, setMessageUnreadError] = useState('');
  const [planToOpen, setPlanToOpen] = useState<string | null>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const timer = useRef<number | null>(null);
  const selectedMinistry =
    ministries.find((ministry) => ministry.id === activeChurchId) ?? ministries[0] ?? null;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('selahset-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!selectedMinistry || !user) return;
    const key = messageReadKey(user.uid, selectedMinistry.id);
    setHasUnreadMessages(false);
    setMessageUnreadError('');
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, String(Date.now()));
    }

    return onSnapshot(
      query(
        collection(db, 'churches', selectedMinistry.id, 'messages'),
        orderBy('createdAt', 'desc'),
        limit(1),
      ),
      (snapshot) => {
        setMessageUnreadError('');
        const latestAt = messageTimestamp(snapshot.docs[0]?.data().createdAt);
        if (!latestAt) return;
        const lastReadAt = Number(localStorage.getItem(key) ?? 0);
        if (activePage === 'messages') {
          if (latestAt > lastReadAt) localStorage.setItem(key, String(latestAt));
          setHasUnreadMessages(false);
        } else {
          setHasUnreadMessages(latestAt > lastReadAt);
        }
      },
      (snapshotError) => {
        const code =
          typeof snapshotError === 'object' &&
          snapshotError !== null &&
          'code' in snapshotError
            ? String(snapshotError.code)
            : '';
        setMessageUnreadError(
          code.includes('permission-denied')
            ? 'Não foi possível consultar mensagens não lidas. Confira as regras do Firestore.'
            : 'Não foi possível acompanhar mensagens não lidas em tempo real.',
        );
        setHasUnreadMessages(false);
      },
    );
  }, [activePage, selectedMinistry?.id, user?.uid]);

  const openLinkedSchedule = useCallback((planId: string) => {
    setPlanToOpen(planId);
    setActivePage('schedules');
    setMobileDrawerOpen(false);
  }, []);
  const clearLinkedSchedule = useCallback(() => setPlanToOpen(null), []);

  function stopMetronome() {
    if (timer.current !== null) {
      window.clearInterval(timer.current);
      timer.current = null;
    }
    setIsPlaying(false);
  }

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
    void audioContext.current?.close();
  }, []);

  async function playBeat() {
    const Context = window.AudioContext;
    if (!Context) {
      setSetupError('Este navegador não oferece suporte a áudio para o metrônomo.');
      return false;
    }
    const context = audioContext.current ?? new Context();
    audioContext.current = context;
    if (context.state === 'suspended') await context.resume();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 1000;
    gain.gain.setValueAtTime(0.16, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.045);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.05);
    return true;
  }

  function startMetronomeTimer(tempo: number) {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = window.setInterval(() => {
      void playBeat();
    }, 60_000 / tempo);
    setIsPlaying(true);
  }

  async function toggleMetronome() {
    if (isPlaying) {
      stopMetronome();
      return;
    }
    if (await playBeat()) startMetronomeTimer(bpm);
  }

  async function handleCreateChurch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setSetupError('');
    const succeeded = await createChurch(churchName);
    setIsSubmitting(false);
    if (succeeded) {
      setAddingMinistry(false);
      setChurchName('');
      setActivePage('home');
    }
  }

  async function handleJoinChurch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setSetupError('');
    const succeeded = await joinChurch(inviteCode);
    setIsSubmitting(false);
    if (succeeded) {
      setAddingMinistry(false);
      setInviteCode('');
      setActivePage('home');
    }
  }

  function openShortcut(shortcut: Shortcut) {
    setMobileDrawerOpen(false);
    if (shortcut === 'metronome') {
      setMetronomeOpen(true);
      return;
    }
    if (shortcut === 'birthdays') {
      setActivePage('home');
      setQuickAction('birthdays');
      setQuickActionRequest((request) => request + 1);
    } else {
      setQuickAction(null);
      setActivePage(shortcut === 'availability' ? 'availability' : 'overview');
    }
  }

  function selectPage(page: MainNavigationPage) {
    setActivePage(page);
    setMobileDrawerOpen(false);
  }

  if (mode === 'setup' || addingMinistry || !selectedMinistry) {
    return (
      <main className="ministry-page ministry-setup-page">
        <header className="ministry-header">
          <SelahSetLogo />
          <div className="ministry-header-actions">
            {onOpenLibrary && (
              <button className="text-button" onClick={onOpenLibrary}>
                Hinário Público
              </button>
            )}
            {addingMinistry && selectedMinistry && (
              <button className="text-button" onClick={() => setAddingMinistry(false)}>
                Voltar ao ministério
              </button>
            )}
            <button className="account-button" onClick={() => void signOutUser()}>
              <LogOut size={16} /> Sair
            </button>
          </div>
        </header>
        {(error || setupError) && (
          <div className="auth-error-banner" role="alert">
            <span>{setupError || error}</span>
            <button className="text-button" onClick={() => { clearError(); setSetupError(''); }}>
              Fechar
            </button>
          </div>
        )}
        <section className="ministry-content">
          <div className="ministry-card">
            <span className="eyebrow">{addingMinistry ? 'ADICIONAR MINISTÉRIO' : 'SELAHSET · MINISTÉRIOS'}</span>
            <h1>{addingMinistry ? 'Conecte-se a outro ministério' : 'Vamos organizar seu ministério?'}</h1>
            <p>Crie um espaço para sua equipe ou entre em um ministério com um código de convite.</p>
            <form className="auth-form ministry-form" onSubmit={(event) => void handleCreateChurch(event)}>
              <label>
                Nome do ministério ou igreja
                <input
                  required
                  maxLength={100}
                  value={churchName}
                  onChange={(event) => setChurchName(event.target.value)}
                  placeholder="Ex.: Ministério de Louvor"
                />
              </label>
              <button className="primary-button auth-submit" disabled={isSubmitting}>
                {isSubmitting ? 'Criando…' : 'Criar Novo Ministério/Igreja'}
              </button>
            </form>
            <div className="setup-divider"><span>ou</span></div>
            <form className="auth-form ministry-form" onSubmit={(event) => void handleJoinChurch(event)}>
              <label>
                Código de convite
                <input
                  required
                  maxLength={16}
                  value={inviteCode}
                  onChange={(event) => setInviteCode(event.target.value)}
                  placeholder="Ex.: LGSCXBFL"
                />
              </label>
              <button className="outline-button auth-submit" disabled={isSubmitting}>
                {isSubmitting ? 'Entrando…' : 'Entrar com Código de Convite'}
              </button>
            </form>
          </div>
        </section>
      </main>
    );
  }

  const selectedPage = navigation.find((item) => item.id === activePage) ?? navigation[0];
  const activePageLabel =
    activePage === 'overview'
      ? 'Panorama de escalas'
      : activePage === 'availability'
        ? 'Indisponibilidades'
        : selectedPage.label;

  return (
    <div className="ministry-app-shell">
      <aside className="ministry-sidebar">
        <div className="ministry-sidebar-brand"><SelahSetLogo /></div>
        <div className="ministry-user-card">
          {user?.photoURL ? (
            <img className="ministry-user-avatar" src={user.photoURL} alt="" referrerPolicy="no-referrer" />
          ) : (
            <span className="ministry-user-avatar ministry-user-initials">
              {initials(user?.displayName ?? user?.email ?? 'Membro')}
            </span>
          )}
          <div className="ministry-user-details">
            <strong>{user?.displayName || user?.email?.split('@')[0] || 'Membro'}</strong>
            <span>{user?.email}</span>
          </div>
          <div className="ministry-user-actions">
            {onOpenLibrary && (
              <button onClick={onOpenLibrary} aria-label="Voltar ao Hinário Público" title="Hinário Público">
                <Music2 size={14} /> Hinário Público
              </button>
            )}
            <button onClick={() => void signOutUser()} aria-label="Sair da conta" title="Sair">
              <LogOut size={14} /> Sair
            </button>
          </div>
        </div>

        <span className="ministry-nav-label">MINISTÉRIO</span>
        <nav className="ministry-nav" aria-label="Navegação do ministério">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={`ministry-nav-item ${activePage === id ? 'active' : ''}`}
              onClick={() => selectPage(id)}
              aria-current={activePage === id ? 'page' : undefined}
            >
              <Icon size={18} />
              <span>{label}</span>
              {id === 'messages' && hasUnreadMessages && (
                <span className="messages-unread-dot" aria-label="Mensagens não lidas" />
              )}
            </button>
          ))}
        </nav>

        <span className="ministry-nav-label shortcut-nav-label">ATALHOS RÁPIDOS</span>
        <nav className="ministry-shortcuts" aria-label="Atalhos rápidos">
          {shortcuts.map((shortcut) => (
            <button key={shortcut.id} onClick={() => openShortcut(shortcut.id)}>
              {shortcut.id === 'metronome' ? <AudioLines size={16} /> : <CalendarDays size={16} />}
              <span>{shortcut.label}</span>
            </button>
          ))}
        </nav>
        <div className="ministry-sidebar-footer">
          <span className="ministry-version">SELAHSET · ÁREA DO MINISTÉRIO</span>
        </div>
      </aside>

      <main className="ministry-main">
        <header className="ministry-topbar">
          <button
            className="ministry-mobile-menu"
            onClick={() => setMobileDrawerOpen((open) => !open)}
            aria-label={mobileDrawerOpen ? 'Fechar menu' : 'Abrir menu'}
            aria-expanded={mobileDrawerOpen}
          >
            {mobileDrawerOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
          <div className="ministry-breadcrumb">
            <span>Área do Ministério</span>
            <span>/</span>
            <strong>{activePageLabel}</strong>
          </div>
          <div className="ministry-topbar-actions">
            <label className="ministry-theme-picker">
              <span className="sr-only">Tema</span>
              <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
                <option value="light">Claro</option>
                <option value="dark">Escuro</option>
                <option value="contrast">Alto contraste</option>
              </select>
            </label>
            <label className="ministry-switcher">
              <CircleUserRound size={17} />
              <span className="sr-only">Ministério ativo</span>
              <select
                value={activeChurchId ?? ''}
                onChange={(event) => {
                  if (event.target.value === '__add__') {
                    setAddingMinistry(true);
                    return;
                  }
                  selectMinistry(event.target.value);
                }}
              >
                {ministries.map((ministry) => (
                  <option value={ministry.id} key={ministry.id}>{ministry.name}</option>
                ))}
                <option value="__add__">+ Adicionar / Entrar em outro Ministério</option>
              </select>
              <ChevronDown size={14} />
            </label>
          </div>
        </header>

        {error && (
          <div className="auth-error-banner" role="alert">
            <span>{error}</span>
            <button className="text-button" onClick={clearError}>Fechar</button>
          </div>
        )}
        {messageUnreadError && activePage !== 'messages' && (
          <div className="auth-error-banner" role="alert">
            <span>{messageUnreadError}</span>
            <button className="text-button" onClick={() => setMessageUnreadError('')}>Fechar</button>
          </div>
        )}

        <div className="ministry-main-content">
          {activePage === 'home' ? (
            <MinistryHomePage
              churchId={selectedMinistry.id}
              churchName={selectedMinistry.name}
              inviteCode={selectedMinistry.inviteCode}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
              ministries={ministries}
              onSelectMinistry={selectMinistry}
              quickAction={quickAction}
              quickActionRequest={quickActionRequest}
              onQuickActionHandled={() => setQuickAction(null)}
              onOpenUnavailability={() => setActivePage('availability')}
              onOpenOverview={() => setActivePage('overview')}
            />
          ) : activePage === 'schedules' ? (
            <SchedulesPage
              churchId={selectedMinistry.id}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
              onOpenOverview={() => setActivePage('overview')}
              initialPlanId={planToOpen}
              onInitialPlanOpened={clearLinkedSchedule}
            />
          ) : activePage === 'availability' ? (
            <UnavailabilityPage
              churchId={selectedMinistry.id}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
            />
          ) : activePage === 'overview' ? (
            <ScheduleOverviewPage
              churchId={selectedMinistry.id}
              onBack={() => setActivePage('schedules')}
            />
          ) : activePage === 'repertoire' ? (
            <RepertoirePage
              churchId={selectedMinistry.id}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
            />
          ) : activePage === 'messages' ? (
            <MessagesPage
              churchId={selectedMinistry.id}
              churchName={selectedMinistry.name}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
              onOpenSchedule={openLinkedSchedule}
            />
          ) : activePage === 'ministry' ? (
            <MinistrySettingsPage
              churchId={selectedMinistry.id}
              churchName={selectedMinistry.name}
              inviteCode={selectedMinistry.inviteCode}
              role={selectedMinistry.role ?? profile.churchRole}
              user={user!}
              profile={profile}
              onMinistryUpdated={(updates) => updateMinistryCache(selectedMinistry.id, updates)}
            />
          ) : (
            <section className="ministry-module-placeholder">
              <span className="ministry-module-icon"><selectedPage.icon size={24} /></span>
              <span className="eyebrow">ÁREA DO MINISTÉRIO</span>
              <h1>{selectedPage.label}</h1>
              <p>{selectedPage.description}. Esta seção será habilitada na próxima etapa do SelahSet.</p>
              <button className="primary-button" onClick={() => selectPage('home')}>
                Voltar ao Início
              </button>
            </section>
          )}
        </div>
      </main>

      {mobileDrawerOpen && (
        <div className="ministry-mobile-drawer-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setMobileDrawerOpen(false);
        }}>
          <aside className="ministry-mobile-drawer" aria-label="Menu e atalhos">
            <div className="ministry-mobile-user">
              <span className="ministry-user-avatar ministry-user-initials">
                {initials(user?.displayName ?? user?.email ?? 'Membro')}
              </span>
              <span><strong>{user?.displayName || 'Membro'}</strong><small>{user?.email}</small></span>
            </div>
            {onOpenLibrary && (
              <button onClick={() => { onOpenLibrary(); setMobileDrawerOpen(false); }}>
                <Music2 size={17} /> Voltar ao Hinário Público
              </button>
            )}
            {shortcuts.map((shortcut) => (
              <button key={shortcut.id} onClick={() => openShortcut(shortcut.id)}>
                {shortcut.id === 'metronome' ? <AudioLines size={17} /> : <CalendarDays size={17} />}
                {shortcut.label}
              </button>
            ))}
            <button onClick={() => void signOutUser()}><LogOut size={17} /> Sair</button>
          </aside>
        </div>
      )}

      <nav className="ministry-mobile-nav" aria-label="Navegação principal">
        {navigation.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            className={activePage === id ? 'active' : ''}
            onClick={() => selectPage(id)}
            aria-current={activePage === id ? 'page' : undefined}
          >
            <Icon size={18} />
            <span>{label}</span>
            {id === 'messages' && hasUnreadMessages && (
              <span className="messages-unread-dot" aria-label="Mensagens não lidas" />
            )}
          </button>
        ))}
      </nav>

      {metronomeOpen && (
        <div
          className="modal-backdrop ministry-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              stopMetronome();
              setMetronomeOpen(false);
            }
          }}
        >
          <section className="dialog-card metronome-dialog" role="dialog" aria-modal="true" aria-labelledby="metronome-title">
            <button
              className="icon-button dialog-close"
              onClick={() => {
                stopMetronome();
                setMetronomeOpen(false);
              }}
              aria-label="Fechar metrônomo"
            >
              <X size={18} />
            </button>
            <span className="eyebrow">ATALHO RÁPIDO</span>
            <h2 id="metronome-title">Metrônomo</h2>
            <span className="metronome-bpm">{bpm}<small> BPM</small></span>
            <label className="metronome-slider">
              <span className="sr-only">Andamento em batidas por minuto</span>
              <input
                type="range"
                min={30}
                max={240}
                value={bpm}
                onChange={(event) => {
                  const nextBpm = Number(event.target.value);
                  setBpm(nextBpm);
                  if (isPlaying) {
                    startMetronomeTimer(nextBpm);
                  }
                }}
              />
              <span><span>30</span><span>240</span></span>
            </label>
            <button className="primary-button metronome-toggle" onClick={() => void toggleMetronome()}>
              {isPlaying ? 'Parar' : 'Iniciar'}
            </button>
            {setupError && <p className="form-message" role="alert">{setupError}</p>}
          </section>
        </div>
      )}
    </div>
  );
}
