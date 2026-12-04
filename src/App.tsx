import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Heart,
  ListMusic,
  LogIn,
  Music2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import hymnbookData from '../data/hinario.json';
import { SelahSetLogo } from './components/brand/SelahSetLogo';
import { SplashScreen } from './components/brand/SplashScreen';
import { MinistryWorkspace } from './components/ministry/MinistryWorkspace';
import { useAuth } from './contexts/AuthContext';
import { Hymn, Hymnbook } from './types/hymn';

const LoginDialog = lazy(() =>
  import('./components/auth/LoginDialog').then((module) => ({
    default: module.LoginDialog,
  })),
);

type Theme = 'light' | 'dark' | 'contrast';
type SectionFilter = 'todos' | 'hino' | 'cantico';

const hymnbook = hymnbookData as Hymnbook;
const themes: Array<{ value: Theme; label: string }> = [
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Escuro' },
  { value: 'contrast', label: 'Alto contraste' },
];

function readStoredTheme(): Theme {
  const value = localStorage.getItem('selahset-theme');
  return value === 'light' || value === 'contrast' ? value : 'dark';
}

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

export default function App() {
  const authState = useAuth();
  const activeProfile = authState.profile;
  const {
    pendingInvite,
    clearPendingInvite,
    joinChurch,
    selectMinistry,
  } = authState;
  const [splashVisible, setSplashVisible] = useState(true);
  const [onboardingVisible, setOnboardingVisible] = useState(false);
  const [loginVisible, setLoginVisible] = useState(false);
  const [ministryVisible, setMinistryVisible] = useState(false);
  const [inviteConfirmationVisible, setInviteConfirmationVisible] = useState(false);
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [inviteToast, setInviteToast] = useState('');
  const [autoJoinInviteCode, setAutoJoinInviteCode] = useState<string | null>(null);
  const autoJoinInProgress = useRef<string | null>(null);
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<SectionFilter>('todos');
  const [selectedTopic, setSelectedTopic] = useState('');
  const [selectedHymn, setSelectedHymn] = useState<Hymn | null>(null);
  const [favorites, setFavorites] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('selahset-favorites') ?? '[]') as number[];
    } catch {
      return [];
    }
  });
  const [showFavorites, setShowFavorites] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [sortByNumber, setSortByNumber] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSplashVisible(false);
      setOnboardingVisible(localStorage.getItem('selahset-onboarded') !== 'true');
    }, 700);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (authState.status === 'ready' && authState.user) {
      setMinistryVisible(true);
    } else if (!authState.user) {
      setMinistryVisible(false);
    }
  }, [
    authState.ministries.length,
    authState.profile?.churchId,
    authState.status,
    authState.user,
  ]);

  useEffect(() => {
    if (!pendingInvite) {
      setInviteConfirmationVisible(false);
      setAutoJoinInviteCode(null);
      autoJoinInProgress.current = null;
      return;
    }

    setOnboardingVisible(false);

    if (authState.status === 'unauthenticated') {
      setLoginVisible(true);
      setInviteConfirmationVisible(false);
      return;
    }

    if (authState.status !== 'ready' || !authState.user) return;
    setLoginVisible(false);

    if (authState.ministries.some((ministry) => ministry.id === pendingInvite.churchId)) {
      selectMinistry(pendingInvite.churchId);
      clearPendingInvite();
      setInviteConfirmationVisible(false);
      setInviteToast(`Você já faz parte de ${pendingInvite.churchName}`);
      return;
    }

    if (autoJoinInviteCode === pendingInvite.code) {
      setInviteConfirmationVisible(false);
      if (autoJoinInProgress.current === pendingInvite.code) return;
      autoJoinInProgress.current = pendingInvite.code;
      void (async () => {
        const joined = await joinChurch(pendingInvite.code);
        autoJoinInProgress.current = null;
        if (joined) {
          clearPendingInvite();
        } else {
          setAutoJoinInviteCode(null);
        }
      })();
      return;
    }

    setInviteConfirmationVisible(true);
  }, [
    authState.ministries,
    authState.status,
    authState.user,
    autoJoinInviteCode,
    clearPendingInvite,
    joinChurch,
    pendingInvite,
    selectMinistry,
  ]);

  useEffect(() => {
    if (!inviteToast) return;
    const timer = window.setTimeout(() => setInviteToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [inviteToast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('selahset-theme', theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem('selahset-favorites', JSON.stringify(favorites));
  }, [favorites]);

  useEffect(() => {
    function handleSearchShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.querySelector<HTMLInputElement>('.search-field input')?.focus();
      }
    }

    window.addEventListener('keydown', handleSearchShortcut);
    return () => window.removeEventListener('keydown', handleSearchShortcut);
  }, []);

  const topics = useMemo(
    () => [...new Set(hymnbook.assuntos.map((topic) => topic.grupo))],
    [],
  );

  const filteredHymns = useMemo(() => {
    const normalizedQuery = normalizeText(query.trim());
    const results = hymnbook.musicas.filter((hymn) => {
      if (section !== 'todos' && hymn.secao !== section) return false;
      if (showFavorites && !favorites.includes(hymn.numero)) return false;
      if (selectedTopic && !hymn.assuntos.some((topic) => topic.grupo === selectedTopic)) return false;
      if (!normalizedQuery) return true;

      const searchableContent = [
        hymn.numero.toString(),
        hymn.titulo,
        hymn.autor ?? '',
        hymn.referencia_biblica ?? '',
        ...hymn.assuntos.flatMap((topic) => [topic.grupo, topic.subgrupo]),
        ...hymn.blocos.flatMap((block) => block.linhas),
      ];
      return searchableContent.some((value) => normalizeText(value).includes(normalizedQuery));
    });

    return sortByNumber
      ? results
      : [...results].sort((a, b) => a.titulo.localeCompare(b.titulo, 'pt-BR'));
  }, [favorites, query, section, selectedTopic, showFavorites, sortByNumber]);

  function toggleFavorite(number: number) {
    setFavorites((current) =>
      current.includes(number)
        ? current.filter((favorite) => favorite !== number)
        : [...current, number],
    );
  }

  function finishOnboarding() {
    localStorage.setItem('selahset-onboarded', 'true');
    setOnboardingVisible(false);
  }

  if (splashVisible) return <SplashScreen />;

  if (
    authState.status === 'ready' &&
    authState.user &&
    activeProfile &&
    ministryVisible
  ) {
    return (
      <>
        {authState.inviteError && (
          <div className="auth-error-banner" role="alert">
            <span>{authState.inviteError}</span>
            <button className="text-button" onClick={authState.clearError}>Fechar</button>
          </div>
        )}
        <MinistryWorkspace
          mode={authState.ministries.length > 0 ? 'ministry' : 'setup'}
          profile={activeProfile}
          onOpenLibrary={() => setMinistryVisible(false)}
        />
        {inviteConfirmationVisible && pendingInvite && (
          <div className="modal-backdrop ministry-modal-backdrop">
            <section
              className="dialog-card invite-confirmation-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="invite-confirmation-title"
            >
              <span className="eyebrow">LINK DE CONVITE</span>
              <h2 id="invite-confirmation-title">
                Deseja mesmo ingressar no {pendingInvite.churchName}?
              </h2>
              <p>Você poderá acessar e participar deste ministério pela sua conta.</p>
              <div className="invite-confirmation-actions">
                <button
                  className="outline-button"
                  disabled={inviteSubmitting}
                  onClick={() => {
                    clearPendingInvite();
                    setInviteConfirmationVisible(false);
                  }}
                >
                  Cancelar
                </button>
                <button
                  className="primary-button"
                  disabled={inviteSubmitting}
                  onClick={() => {
                    setInviteSubmitting(true);
                    void (async () => {
                      const joined = await joinChurch(pendingInvite.code);
                      setInviteSubmitting(false);
                      if (joined) {
                        clearPendingInvite();
                        setInviteConfirmationVisible(false);
                      }
                    })();
                  }}
                >
                  {inviteSubmitting ? 'Entrando…' : 'Sim, ingressar'}
                </button>
              </div>
            </section>
          </div>
        )}
        {inviteToast && <div className="invite-toast" role="status">{inviteToast}</div>}
      </>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand"><SelahSetLogo /></div>
        <div className="sidebar-section-label">ESPAÇO DE LOUVOR</div>
        <nav className="side-nav" aria-label="Navegação principal">
          <button className={!showFavorites ? 'nav-item active' : 'nav-item'} onClick={() => setShowFavorites(false)}>
            <BookOpen size={18} /><span>Hinário</span><span className="nav-count">516</span>
          </button>
          <button className={showFavorites ? 'nav-item active' : 'nav-item'} onClick={() => setShowFavorites((value) => !value)}>
            <Heart size={18} /><span>Favoritos</span><span className="nav-count">{favorites.length}</span>
          </button>
          <button className="nav-item nav-item-muted" onClick={() => setLoginVisible(true)}>
            <ListMusic size={18} /><span>Minhas listas</span><span className="soon-dot" />
          </button>
        </nav>
        <div className="sidebar-bottom">
          <div className="offline-indicator"><span className="online-dot" /><span>Disponível offline</span></div>
          <button className="sidebar-help" onClick={() => setOnboardingVisible(true)}>
            <CircleHelp size={17} /> Ajuda e novidades
          </button>
          <div className="sidebar-version">SELAHSET · VERSÃO 1.0</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="mobile-brand"><SelahSetLogo variant="icon" /></div>
          <div className="breadcrumbs"><span>Biblioteca</span><ChevronRight size={14} /><strong>{showFavorites ? 'Favoritos' : 'Hinário'}</strong></div>
          <div className="topbar-actions">
            <label className="theme-picker" aria-label="Tema visual">
              <Sun size={16} />
              <select value={theme} onChange={(event) => setTheme(event.target.value as Theme)} aria-label="Selecionar tema">
                {themes.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
              </select>
              <ChevronDown size={13} />
            </label>
            <button
              className="account-button"
              onClick={() => {
                if (authState.user && authState.status === 'error') {
                  void authState.retryProfile();
                } else if (authState.user) {
                  setMinistryVisible(true);
                } else {
                  setLoginVisible(true);
                }
              }}
            >
              <span className="account-avatar"><LogIn size={15} /></span>
              <span>
                {authState.status === 'error'
                  ? 'Tentar novamente'
                  : authState.user
                    ? 'Área do Ministério'
                    : 'Entrar'}
              </span>
            </button>
          </div>
        </header>
        {(authState.error || authState.inviteError) && (
          <div className="auth-error-banner" role="alert">
            <span>{authState.error || authState.inviteError}</span>
            {authState.status === 'error' ? (
              <button className="text-button" onClick={() => void authState.retryProfile()}>
                Tentar novamente
              </button>
            ) : (
              <button className="text-button" onClick={authState.clearError}>
                Fechar
              </button>
            )}
          </div>
        )}

        <div className="content-wrap">
          <section className="welcome-strip">
            <div className="welcome-copy">
              <span className="eyebrow"><Sparkles size={13} /> UM ESPAÇO PARA CULTIVAR A ADORAÇÃO</span>
              <h1>Encontre o cântico <span>certo para hoje.</span></h1>
              <p>Explore a coleção, encontre inspiração e prepare seu próximo momento de louvor.</p>
            </div>
            <div className="welcome-art" aria-hidden="true">
              <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" />
              <Music2 className="art-note note-one" size={27} /><Music2 className="art-note note-two" size={18} />
              <span className="art-sparkle">✳</span>
            </div>
          </section>

          <section className="collection-heading">
            <div>
              <div className="eyebrow collection-eyebrow"><span className="heading-rule" /> SUA BIBLIOTECA</div>
              <h2>{showFavorites ? 'Seus favoritos' : 'Hinário'}</h2>
              <p>{showFavorites ? 'Seus cânticos salvos, sempre à mão.' : 'Uma coleção para acompanhar cada momento de adoração.'}</p>
            </div>
            <div className="collection-total"><strong>{filteredHymns.length.toString().padStart(3, '0')}</strong><span>cânticos</span></div>
          </section>

          <section className="library-toolbar" aria-label="Busca e filtros">
            <label className="search-field">
              <Search size={19} />
              <input
                type="search"
                placeholder="Buscar por título, número, letra ou tema..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Buscar hinos"
              />
              {query && <button className="clear-search" onClick={() => setQuery('')} aria-label="Limpar busca"><X size={15} /></button>}
              <kbd>Ctrl K</kbd>
            </label>
            <div className="toolbar-actions">
              <button className={`outline-button ${showFilters ? 'button-selected' : ''}`} onClick={() => setShowFilters((value) => !value)}>
                <SlidersHorizontal size={16} /> Filtros <ChevronDown size={14} />
              </button>
              <button className="outline-button sort-button" onClick={() => setSortByNumber((value) => !value)} title="Alternar ordenação">
                <ArrowDownAZ size={16} /><span>{sortByNumber ? 'Nº' : 'A–Z'}</span>
              </button>
            </div>
          </section>

          {showFilters && (
            <section className="filter-panel">
              <div className="filter-group">
                <span className="filter-label">TIPO</span>
                <div className="filter-chips">
                  {[
                    ['todos', 'Todos'],
                    ['hino', 'Hinos'],
                    ['cantico', 'Cânticos'],
                  ].map(([value, label]) => (
                    <button className={section === value ? 'filter-chip selected' : 'filter-chip'} key={value} onClick={() => setSection(value as SectionFilter)}>
                      {section === value && <Check size={13} />}{label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="filter-group">
                <span className="filter-label">ASSUNTO</span>
                <select className="topic-select" value={selectedTopic} onChange={(event) => setSelectedTopic(event.target.value)}>
                  <option value="">Todos os assuntos</option>
                  {topics.map((topic) => <option value={topic} key={topic}>{topic}</option>)}
                </select>
              </div>
              {(section !== 'todos' || selectedTopic) && (
                <button className="text-button clear-filters" onClick={() => { setSection('todos'); setSelectedTopic(''); }}>Limpar filtros</button>
              )}
            </section>
          )}

          {!showFilters && (
            <div className="category-row">
              {[
                ['todos', 'Todos'],
                ['hino', 'Hinos'],
                ['cantico', 'Cânticos'],
              ].map(([value, label]) => (
                <button className={section === value ? 'category-tab selected' : 'category-tab'} key={value} onClick={() => setSection(value as SectionFilter)}>
                  {label}<span>{value === 'todos' ? hymnbook.total : hymnbook.musicas.filter((hymn) => hymn.secao === value).length}</span>
                </button>
              ))}
              <button className="topic-shortcut" onClick={() => setShowFilters(true)}>Assuntos <ChevronDown size={13} /></button>
            </div>
          )}

          {filteredHymns.length > 0 ? (
            <section className="hymn-grid" aria-label="Resultados do hinário">
              {filteredHymns.map((hymn) => (
                <article
                  className="hymn-card"
                  key={hymn.numero}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedHymn(hymn)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedHymn(hymn);
                    }
                  }}
                >
                  <div className="hymn-card-top">
                    <span className="hymn-number">{String(hymn.numero).padStart(3, '0')}</span>
                    <button
                      className={`favorite-button ${favorites.includes(hymn.numero) ? 'is-favorite' : ''}`}
                      onClick={(event) => { event.stopPropagation(); toggleFavorite(hymn.numero); }}
                      aria-label={favorites.includes(hymn.numero) ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
                    >
                      <Heart size={17} fill={favorites.includes(hymn.numero) ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                  <h3>{hymn.titulo}</h3>
                  <p className="hymn-author">{hymn.autor}</p>
                  <div className="hymn-card-footer">
                    <span className="hymn-section-tag">{hymn.secao === 'hino' ? 'Hino' : 'Cântico'}</span>
                    <span className="hymn-key">{hymn.tom} <span>·</span> {hymn.blocos.length} partes</span>
                    <ArrowRight size={15} className="hymn-arrow" />
                  </div>
                </article>
              ))}
            </section>
          ) : (
            <div className="empty-state">
              <div className="empty-icon"><Search size={23} /></div>
              <h3>Nenhum cântico encontrado</h3>
              <p>Tente outro termo ou ajuste os filtros para ampliar sua busca.</p>
              <button className="text-button" onClick={() => { setQuery(''); setSection('todos'); setSelectedTopic(''); setShowFavorites(false); }}>Limpar busca e filtros</button>
            </div>
          )}
          <footer className="page-footer"><span>Conteúdo para momentos de adoração.</span><span>Fonte do hinário: {hymnbook.versao_fonte}</span></footer>
        </div>
      </main>

      {selectedHymn && (
        <div className="modal-backdrop hymn-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedHymn(null)}>
          <section className="dialog-card hymn-dialog" role="dialog" aria-modal="true" aria-labelledby="hymn-title">
            <div className="hymn-dialog-toolbar">
              <button className="back-button" onClick={() => setSelectedHymn(null)}><ChevronLeft size={17} /> Biblioteca</button>
              <div className="dialog-toolbar-actions">
                <button className={`favorite-button ${favorites.includes(selectedHymn.numero) ? 'is-favorite' : ''}`} onClick={() => toggleFavorite(selectedHymn.numero)} aria-label="Alternar favorito">
                  <Heart size={18} fill={favorites.includes(selectedHymn.numero) ? 'currentColor' : 'none'} />
                </button>
                <button className="icon-button" onClick={() => setSelectedHymn(null)} aria-label="Fechar"><X size={19} /></button>
              </div>
            </div>
            <div className="hymn-detail-heading">
              <span className="hymn-number detail-number">{String(selectedHymn.numero).padStart(3, '0')} <span>·</span> {selectedHymn.secao === 'hino' ? 'HINO' : 'CÂNTICO'}</span>
              <h2 id="hymn-title">{selectedHymn.titulo}</h2>
              <p>{selectedHymn.autor}{selectedHymn.ano ? ` · ${selectedHymn.ano}` : ''}</p>
              <div className="hymn-meta">
                <span><Music2 size={14} /> Tom original: {selectedHymn.tom}</span>
                {selectedHymn.referencia_biblica && <span><BookOpen size={14} /> {selectedHymn.referencia_biblica}</span>}
              </div>
            </div>
            <div className="lyrics-scroll">
              {selectedHymn.blocos.map((block, index) => (
                <div className="lyric-block" key={`${block.tipo}-${index}`}>
                  <span className="lyric-type">{block.tipo === 'refrao' ? 'REFRÃO' : `ESTROFE ${selectedHymn.blocos.slice(0, index + 1).filter((part) => part.tipo === 'estrofe').length}`}</span>
                  <div className="lyric-lines">
                    {block.linhas.map((line, lineIndex) => <p key={`${lineIndex}-${line}`}>{line}</p>)}
                  </div>
                </div>
              ))}
            </div>
            <div className="hymn-dialog-footer">
              <span><Clock3 size={14} /> {selectedHymn.blocos.reduce((sum, block) => sum + block.linhas.length, 0)} versos</span>
              <span>{selectedHymn.assuntos[0]?.subgrupo ?? 'Hinário'}</span>
            </div>
          </section>
        </div>
      )}

      {onboardingVisible && (
        <div className="modal-backdrop onboarding-backdrop">
          <section className="dialog-card onboarding-dialog" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
            <button className="icon-button dialog-close" onClick={finishOnboarding} aria-label="Fechar"><X size={19} /></button>
            <div className="onboarding-symbol"><SelahSetLogo /></div>
            <span className="eyebrow">HINÁRIO DIGITAL · 516 CÂNTICOS</span>
            <h2 id="onboarding-title">Uma pausa para <span>adorar.</span></h2>
            <p>Encontre hinos, explore letras e guarde seus favoritos. Sua biblioteca fica disponível mesmo sem conexão.</p>
            <div className="onboarding-features">
              <span><Search size={15} /> Busca por letras e temas</span>
              <span><Heart size={15} /> Favoritos neste dispositivo</span>
            </div>
            <button className="primary-button onboarding-cta" onClick={finishOnboarding}>Explorar o hinário <ArrowRight size={17} /></button>
          </section>
        </div>
      )}

      {loginVisible && (
        <Suspense fallback={null}>
          <LoginDialog
            onClose={() => setLoginVisible(false)}
            startInRegistration={Boolean(pendingInvite)}
            inviteName={pendingInvite?.churchName}
            onAuthenticated={(isNewUser) => {
              setAutoJoinInviteCode(
                isNewUser ? pendingInvite?.code ?? null : null,
              );
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
