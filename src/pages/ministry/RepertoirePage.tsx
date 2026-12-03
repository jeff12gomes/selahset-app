import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
} from 'firebase/firestore';
import {
  AudioLines,
  BookOpen,
  Check,
  Clock3,
  ExternalLink,
  FileText,
  FolderOpen,
  Music2,
  Plus,
  Search,
  Video,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import hymnbookData from '../../../data/hinario.json';
import type { MinistryMembership } from '../../contexts/AuthContext';
import { ChordProContent } from '../../components/ministry/ChordProContent';
import { StageMode, type StageCue } from '../../components/ministry/StageMode';
import { db } from '../../lib/firebase';
import { transposeChordPro, transposeKey } from '../../lib/chordPro';
import { hymnToChordPro } from '../../lib/hymnbook';
import type { Hymn, Hymnbook } from '../../types/hymn';

type MinistrySong = {
  id: string;
  title: string;
  artist: string;
  originalKey: string;
  bpm: number | null;
  classification: string;
  chordPro: string;
  youtubeUrl: string;
  spotifyUrl: string;
  sourceHymnNumber: number | null;
};

type RepertoireTab = 'songs' | 'classifications' | 'artists';
const hymnbook = hymnbookData as Hymnbook;
const defaultClassifications = ['Adoração', 'Alegria', 'Consagração', 'Louvor', 'Especiais'];

interface RepertoirePageProps {
  churchId: string;
  role: MinistryMembership['role'];
  user: User;
}

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

function initials(value: string) {
  return value
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toLocaleUpperCase('pt-BR');
}

function firestoreError(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O Firestore negou o acesso ao repertório. Confira as regras deste ministério.';
  }
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
}

function safeReferenceUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

function isLeader(role: MinistryMembership['role']) {
  return role === 'owner' || role === 'lider' || role === 'admin';
}

function songFromSnapshot(id: string, data: Record<string, unknown>): MinistrySong {
  return {
    id,
    title: typeof data.title === 'string' ? data.title : 'Música sem título',
    artist: typeof data.artist === 'string' ? data.artist : '',
    originalKey: typeof data.originalKey === 'string' ? data.originalKey : '',
    bpm: typeof data.bpm === 'number' ? data.bpm : null,
    classification: typeof data.classification === 'string' ? data.classification : '',
    chordPro: typeof data.chordPro === 'string' ? data.chordPro : '',
    youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : '',
    spotifyUrl: typeof data.spotifyUrl === 'string' ? data.spotifyUrl : '',
    sourceHymnNumber: typeof data.sourceHymnNumber === 'number' ? data.sourceHymnNumber : null,
  };
}

export function RepertoirePage({ churchId, role, user }: RepertoirePageProps) {
  const [songs, setSongs] = useState<MinistrySong[]>([]);
  const [classifications, setClassifications] = useState<string[]>(defaultClassifications);
  const [canManage, setCanManage] = useState(isLeader(role));
  const [activeTab, setActiveTab] = useState<RepertoireTab>('songs');
  const [search, setSearch] = useState('');
  const [classificationFilter, setClassificationFilter] = useState('');
  const [artistFilter, setArtistFilter] = useState('');
  const [selectedSong, setSelectedSong] = useState<MinistrySong | null>(null);
  const [selectedHymn, setSelectedHymn] = useState<Hymn | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [hymnSearch, setHymnSearch] = useState('');
  const [newClassification, setNewClassification] = useState('');
  const [classificationOpen, setClassificationOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [originalKey, setOriginalKey] = useState('');
  const [bpm, setBpm] = useState('');
  const [classification, setClassification] = useState(defaultClassifications[0]);
  const [chordPro, setChordPro] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [transposeOffset, setTransposeOffset] = useState(0);
  const [stageOpen, setStageOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    setCanManage(isLeader(role));
    setIsLoading(true);
    setError('');
    Promise.all([
      getDocs(collection(db, 'churches', churchId, 'songs')),
      getDocs(collection(db, 'churches', churchId, 'classifications')),
      isLeader(role) ? Promise.resolve(null) : getDoc(doc(db, 'churches', churchId, 'members', user.uid)),
    ])
      .then(([songSnapshot, classificationSnapshot, memberSnapshot]) => {
        if (cancelled) return;
        setSongs(songSnapshot.docs
          .filter((snapshot) => snapshot.data().active !== false)
          .map((snapshot) => songFromSnapshot(snapshot.id, snapshot.data())));
        setClassifications([
          ...defaultClassifications,
          ...classificationSnapshot.docs
            .map((snapshot) => snapshot.data().name)
            .filter((name): name is string =>
              typeof name === 'string' && !defaultClassifications.includes(name),
            ),
        ]);
        if (!isLeader(role)) {
          setCanManage(memberSnapshot?.data()?.canManageSongs === true);
        }
        setIsLoading(false);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(firestoreError(loadError));
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [churchId, role, user.uid]);

  const filteredSongs = useMemo(() => {
    const term = normalizeText(search.trim());
    return songs.filter((song) => {
      if (classificationFilter && song.classification !== classificationFilter) return false;
      if (artistFilter && song.artist !== artistFilter) return false;
      return !term || normalizeText([
        song.title,
        song.artist,
        song.classification,
        song.chordPro,
      ].join(' ')).includes(term);
    }).sort((left, right) => left.title.localeCompare(right.title, 'pt-BR'));
  }, [artistFilter, classificationFilter, search, songs]);

  const filteredHymns = useMemo(() => {
    const term = normalizeText(hymnSearch.trim());
    return hymnbook.musicas.filter((hymn) =>
      !term || normalizeText([
        hymn.numero.toString(),
        hymn.titulo,
        hymn.autor ?? '',
        ...hymn.blocos.flatMap((block) => block.linhas),
      ].join(' ')).includes(term),
    );
  }, [hymnSearch]);

  const artists = useMemo(
    () => [...new Set(songs.map((song) => song.artist.trim()).filter(Boolean))]
      .filter((name) => normalizeText(name).includes(normalizeText(search.trim())))
      .sort((left, right) => left.localeCompare(right, 'pt-BR')),
    [search, songs],
  );
  const importedHymnNumbers = useMemo(
    () => new Set(songs.flatMap((song) => song.sourceHymnNumber === null ? [] : [song.sourceHymnNumber])),
    [songs],
  );

  function resetSongForm() {
    setSelectedHymn(null);
    setTitle('');
    setArtist('');
    setOriginalKey('');
    setBpm('');
    setClassification(defaultClassifications[0]);
    setChordPro('');
    setYoutubeUrl('');
    setSpotifyUrl('');
  }

  function selectHymn(hymn: Hymn) {
    setSelectedHymn(hymn);
    setTitle(hymn.titulo);
    setArtist(hymn.autor ?? '');
    setOriginalKey(hymn.tom ?? '');
    setClassification(hymn.secao === 'hino' ? 'Especiais' : 'Louvor');
    setChordPro(hymnToChordPro(hymn));
  }

  async function saveSong(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if ((youtubeUrl && !safeReferenceUrl(youtubeUrl)) || (spotifyUrl && !safeReferenceUrl(spotifyUrl))) {
      setError('Use links de referência com endereço HTTP ou HTTPS.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const created = await addDoc(collection(db, 'churches', churchId, 'songs'), {
        title: title.trim(),
        artist: artist.trim(),
        originalKey: originalKey.trim(),
        bpm: bpm ? Number(bpm) : null,
        classification,
        chordPro: chordPro.trim(),
        youtubeUrl: youtubeUrl.trim(),
        spotifyUrl: spotifyUrl.trim(),
        source: selectedHymn ? 'hinario-selahset' : 'ministry',
        sourceHymnNumber: selectedHymn?.numero ?? null,
        active: true,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setSongs((current) => [...current, {
        id: created.id,
        title: title.trim(),
        artist: artist.trim(),
        originalKey: originalKey.trim(),
        bpm: bpm ? Number(bpm) : null,
        classification,
        chordPro: chordPro.trim(),
        youtubeUrl: youtubeUrl.trim(),
        spotifyUrl: spotifyUrl.trim(),
        sourceHymnNumber: selectedHymn?.numero ?? null,
      }]);
      setAddOpen(false);
      resetSongForm();
    } catch (saveError) {
      setError(firestoreError(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function createClassification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newClassification.trim();
    if (!name || classifications.some((value) => normalizeText(value) === normalizeText(name))) return;
    setIsSaving(true);
    setError('');
    try {
      await addDoc(collection(db, 'churches', churchId, 'classifications'), {
        name,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setClassifications((current) => [...current, name]);
      setClassification(name);
      setClassificationFilter(name);
      setActiveTab('songs');
      setClassificationOpen(false);
      setNewClassification('');
    } catch (saveError) {
      setError(firestoreError(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  function openAddModal() {
    resetSongForm();
    setHymnSearch('');
    setAddOpen(true);
  }

  const selectedOffsetKey = selectedSong
    ? transposeKey(selectedSong.originalKey, transposeOffset)
    : '';
  const stageCue: StageCue | null = selectedSong
    ? {
        id: selectedSong.id,
        type: 'song',
        title: selectedSong.title,
        artist: selectedSong.artist,
        originalKey: selectedSong.originalKey,
        targetKey: selectedOffsetKey,
        bpm: selectedSong.bpm ?? undefined,
        chordPro: selectedSong.chordPro,
      }
    : null;

  return (
    <div className="repertoire-page">
      {error && (
        <div className="ministry-error" role="alert">
          <AudioLines size={17} />
          <span>{error}</span>
          <button className="text-button" onClick={() => setError('')}>Fechar</button>
        </div>
      )}

      <header className="schedules-page-heading repertoire-heading">
        <div>
          <span className="eyebrow">ACERVO MUSICAL DO MINISTÉRIO</span>
          <h1>Repertório</h1>
          <p>Organize músicas, cifras e referências em um só lugar.</p>
        </div>
        {canManage && (
          <button className="primary-button" onClick={openAddModal}>
            <Plus size={16} /> Música
          </button>
        )}
      </header>

      <div className="repertoire-toolbar">
        <label className="search-field">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por música, autor ou letra"
            aria-label="Buscar no repertório"
          />
          {search && <button className="clear-search" onClick={() => setSearch('')} aria-label="Limpar busca"><X size={14} /></button>}
        </label>
      </div>

      <nav className="repertoire-tabs" aria-label="Seções do repertório">
        {([
          ['songs', 'Músicas', Music2],
          ['classifications', 'Pastas / Classificações', FolderOpen],
          ['artists', 'Artistas / Autores', AudioLines],
        ] as const).map(([id, label, Icon]) => (
          <button
            key={id}
            className={activeTab === id ? 'active' : ''}
            onClick={() => {
              setActiveTab(id);
              setArtistFilter('');
              if (id !== 'classifications') setClassificationFilter('');
            }}
            aria-current={activeTab === id ? 'page' : undefined}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
      </nav>

      {activeTab === 'classifications' && (
        <section className="classification-browser" aria-label="Pastas do repertório">
          <div className="classification-card-grid">
            {classifications.map((item) => {
              const count = songs.filter((song) => song.classification === item).length;
              return (
                <button
                  className={`classification-card ${classificationFilter === item ? 'selected' : ''}`}
                  key={item}
                  onClick={() => {
                    setClassificationFilter(item);
                    setActiveTab('songs');
                  }}
                >
                  <span><FolderOpen size={18} /></span>
                  <strong>{item}</strong>
                  <small>{count} {count === 1 ? 'música' : 'músicas'}</small>
                </button>
              );
            })}
            {canManage && (
              <button className="classification-create-card" onClick={() => setClassificationOpen(true)}>
                <Plus size={18} /> Criar classificação
              </button>
            )}
          </div>
        </section>
      )}

      {activeTab === 'artists' && (
        <section className="artist-browser" aria-label="Artistas e autores">
          <div className="artist-filter-list">
            {artists.map((name) => {
              const count = songs.filter((song) => song.artist === name).length;
              return (
                <button
                  className={artistFilter === name ? 'active' : ''}
                  key={name}
                  onClick={() => {
                    setArtistFilter(name);
                    setActiveTab('songs');
                  }}
                >
                  <span className="birthday-avatar">{initials(name)}</span>
                  <strong>{name}</strong>
                  <small>{count}</small>
                </button>
              );
            })}
            {!artists.length && <p className="repertoire-empty-inline">Autores aparecem aqui quando houver músicas cadastradas.</p>}
          </div>
        </section>
      )}

      {activeTab === 'songs' && (
        <>
          {(classificationFilter || artistFilter) && (
            <div className="repertoire-active-filter">
              <span>{classificationFilter || artistFilter}</span>
              <button onClick={() => { setClassificationFilter(''); setArtistFilter(''); }}>Limpar filtro <X size={13} /></button>
            </div>
          )}
          {isLoading ? (
            <div className="dashboard-empty-card"><p>Carregando repertório…</p></div>
          ) : filteredSongs.length ? (
            <section className="repertoire-song-grid" aria-label="Músicas do ministério">
              {filteredSongs.map((song) => (
                <button className="repertoire-song-card" key={song.id} onClick={() => {
                  setSelectedSong(song);
                  setTransposeOffset(0);
                }}>
                  <span className="repertoire-song-icon"><Music2 size={17} /></span>
                  <span className="repertoire-song-copy">
                    <strong>{song.title}</strong>
                    <small>{song.artist || 'Artista/autor não informado'}</small>
                    {song.classification && <span className="repertoire-classification">{song.classification}</span>}
                  </span>
                  {song.originalKey && <span className="repertoire-key-badge">{song.originalKey}</span>}
                  <span className="repertoire-resource-icons" aria-label="Recursos disponíveis">
                    {song.chordPro && <FileText size={14} aria-label="Letra e cifra" />}
                    {song.chordPro.includes('[') && <Music2 size={14} aria-label="Cifra ChordPro" />}
                    {song.spotifyUrl && <AudioLines size={14} aria-label="Áudio ou Spotify" />}
                    {song.youtubeUrl && <Video size={14} aria-label="Vídeo ou YouTube" />}
                  </span>
                </button>
              ))}
            </section>
          ) : (
            <div className="repertoire-empty-state">
              <span><Music2 size={23} /></span>
              <h2>{search ? 'Nenhuma música encontrada' : 'Seu acervo começa aqui'}</h2>
              <p>{search ? 'Tente outro título, autor ou trecho da letra.' : 'Adicione músicas do hinário SelahSet ou cadastre o repertório da equipe.'}</p>
              {canManage && <button className="primary-button" onClick={openAddModal}><Plus size={15} /> Adicionar música</button>}
            </div>
          )}
        </>
      )}

      {selectedSong && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelectedSong(null)}>
          <section className="dialog-card repertoire-detail-modal" role="dialog" aria-modal="true" aria-labelledby="repertoire-detail-title">
            <header className="repertoire-detail-toolbar">
              <span className="eyebrow">ACERVO DO MINISTÉRIO</span>
              <button className="icon-button" onClick={() => setSelectedSong(null)} aria-label="Fechar"><X size={18} /></button>
            </header>
            <div className="repertoire-detail-heading">
              <h2 id="repertoire-detail-title">{selectedSong.title}</h2>
              <p>{selectedSong.artist || 'Artista/autor não informado'}{selectedSong.classification ? ` · ${selectedSong.classification}` : ''}</p>
              <div className="repertoire-song-meta">
                {selectedSong.originalKey && <span>Tom original: {selectedSong.originalKey}</span>}
                {selectedSong.bpm && <span><Clock3 size={13} /> {selectedSong.bpm} BPM</span>}
              </div>
            </div>
            <div className="transpose-controls" aria-label="Transposição da música">
              <span>Tom atual: <strong>{selectedOffsetKey || '—'}</strong></span>
              <button onClick={() => setTransposeOffset((value) => value - 1)} aria-label="Transpor um semitom abaixo">−1</button>
              <button onClick={() => setTransposeOffset(0)} className={transposeOffset === 0 ? 'active' : ''}>Original</button>
              <button onClick={() => setTransposeOffset((value) => value + 1)} aria-label="Transpor um semitom acima">+1</button>
            </div>
            <div className="repertoire-detail-scroll">
              {selectedSong.chordPro
                ? <ChordProContent value={transposeChordPro(selectedSong.chordPro, transposeOffset)} />
                : <p className="repertoire-no-lyrics">Esta música ainda não tem letra ou cifra cadastrada.</p>}
            </div>
            <footer className="repertoire-detail-footer">
              <div className="repertoire-reference-links">
                {safeReferenceUrl(selectedSong.youtubeUrl) && <a href={safeReferenceUrl(selectedSong.youtubeUrl)} target="_blank" rel="noreferrer"><Video size={15} /> YouTube <ExternalLink size={12} /></a>}
                {safeReferenceUrl(selectedSong.spotifyUrl) && <a href={safeReferenceUrl(selectedSong.spotifyUrl)} target="_blank" rel="noreferrer"><AudioLines size={15} /> Spotify <ExternalLink size={12} /></a>}
              </div>
              <button className="primary-button" onClick={() => setStageOpen(true)} disabled={!selectedSong.chordPro}>
                <BookOpen size={15} /> Modo Palco
              </button>
            </footer>
          </section>
        </div>
      )}

      {addOpen && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !isSaving) {
            setAddOpen(false);
            resetSongForm();
          }
        }}>
          <section className="dialog-card ministry-modal repertoire-add-modal" role="dialog" aria-modal="true" aria-labelledby="add-song-title">
            <button className="icon-button dialog-close" disabled={isSaving} onClick={() => { setAddOpen(false); resetSongForm(); }} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">AMPLIAR O ACERVO</span>
            <h2 id="add-song-title">Adicionar música</h2>
            <div className="repertoire-add-layout">
              <section className="hymn-import-panel">
                <h3><BookOpen size={15} /> Importar do Hinário SelahSet</h3>
                <label className="search-field">
                  <Search size={14} />
                  <input value={hymnSearch} onChange={(event) => setHymnSearch(event.target.value)} placeholder="Buscar entre 516 hinos e cânticos" aria-label="Buscar no hinário para importar" />
                </label>
                <div className="hymn-import-results">
                  {filteredHymns.map((hymn) => {
                    const imported = importedHymnNumbers.has(hymn.numero);
                    return (
                      <button
                        key={hymn.numero}
                        className={selectedHymn?.numero === hymn.numero ? 'selected' : ''}
                        disabled={imported}
                        onClick={() => selectHymn(hymn)}
                      >
                        <span className="hymn-number">{String(hymn.numero).padStart(3, '0')}</span>
                        <span><strong>{hymn.titulo}</strong><small>{hymn.autor || 'Autor não informado'} · {hymn.secao === 'hino' ? 'Hino' : 'Cântico'}</small></span>
                        {imported ? <Check size={15} /> : <Plus size={15} />}
                      </button>
                    );
                  })}
                  {!filteredHymns.length && <p className="repertoire-empty-inline">Nenhum item do hinário corresponde à busca.</p>}
                </div>
                <small className="repertoire-hymn-count">Hinário: 144 hinos · 372 cânticos</small>
              </section>
              <form className="auth-form ministry-form repertoire-song-form" onSubmit={(event) => void saveSong(event)}>
                <h3>{selectedHymn ? 'Revise e importe' : 'Cadastrar música nova'}</h3>
                <label>Título<input required maxLength={140} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
                <label>Artista / Autor<input maxLength={140} value={artist} onChange={(event) => setArtist(event.target.value)} /></label>
                <div className="repertoire-form-row">
                  <label>Tom original<input maxLength={8} value={originalKey} onChange={(event) => setOriginalKey(event.target.value)} placeholder="G, Bm…" /></label>
                  <label>BPM<input type="number" min="1" max="300" value={bpm} onChange={(event) => setBpm(event.target.value)} placeholder="90" /></label>
                </div>
                <label>Classificação / Pasta
                  <select value={classification} onChange={(event) => setClassification(event.target.value)}>
                    {classifications.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <label>Link do YouTube<input type="url" maxLength={500} value={youtubeUrl} onChange={(event) => setYoutubeUrl(event.target.value)} placeholder="https://youtube.com/…" /></label>
                <label>Link do Spotify<input type="url" maxLength={500} value={spotifyUrl} onChange={(event) => setSpotifyUrl(event.target.value)} placeholder="https://open.spotify.com/…" /></label>
                <label>Letra / cifra ChordPro<textarea rows={7} maxLength={12000} value={chordPro} onChange={(event) => setChordPro(event.target.value)} placeholder="[G]Exemplo de letra com [D]acordes" /></label>
                <div className="chordpro-preview">
                  <strong>Pré-visualização</strong>
                  {chordPro.trim()
                    ? <ChordProContent value={chordPro} />
                    : <small>Os acordes aparecerão alinhados acima da letra.</small>}
                </div>
                {error && <p className="form-message" role="alert">{error}</p>}
                <button className="primary-button auth-submit" disabled={isSaving || !canManage}>
                  {isSaving ? 'Salvando…' : selectedHymn ? 'Adicionar ao repertório' : 'Cadastrar música'}
                </button>
              </form>
            </div>
          </section>
        </div>
      )}

      {classificationOpen && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setClassificationOpen(false)}>
          <section className="dialog-card ministry-modal classification-modal" role="dialog" aria-modal="true" aria-labelledby="classification-title">
            <button className="icon-button dialog-close" onClick={() => setClassificationOpen(false)} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">PASTAS DO MINISTÉRIO</span>
            <h2 id="classification-title">Nova classificação</h2>
            <form className="auth-form ministry-form" onSubmit={(event) => void createClassification(event)}>
              <label>Nome da pasta<input required maxLength={70} value={newClassification} onChange={(event) => setNewClassification(event.target.value)} placeholder="Ex.: Jovens IDE, Santa Ceia" /></label>
              {error && <p className="form-message" role="alert">{error}</p>}
              <button className="primary-button auth-submit" disabled={isSaving}>{isSaving ? 'Salvando…' : 'Criar pasta'}</button>
            </form>
          </section>
        </div>
      )}

      {stageOpen && stageCue && (
        <StageMode items={[stageCue]} onClose={() => setStageOpen(false)} />
      )}
    </div>
  );
}
