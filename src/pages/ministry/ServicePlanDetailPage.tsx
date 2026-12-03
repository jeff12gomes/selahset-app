import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  collection,
  doc,
  getDocs,
  increment,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  BookOpen,
  Clock3,
  Copy,
  Music2,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import hymnbookData from '../../../data/hinario.json';
import type { User } from 'firebase/auth';
import { StageMode, type StageCue } from '../../components/ministry/StageMode';
import { db } from '../../lib/firebase';
import { hymnToChordPro } from '../../lib/hymnbook';
import type { Hymnbook } from '../../types/hymn';

type SongChoice = {
  id: string;
  title: string;
  artist: string;
  originalKey: string;
  chordPro: string;
  bpm: number | null;
  youtubeUrl: string;
  spotifyUrl: string;
};

type SetlistItem = SongChoice & {
  id: string;
  songId: string;
  kind: 'song' | 'moment';
  targetKey: string;
  duration: number;
  technicalNotes: { band: string; audio: string; media: string };
  order: number;
};

interface ServicePlanDetailPageProps {
  churchId: string;
  planId: string;
  planTitle: string;
  planTime: string;
  canManage: boolean;
  user: User;
  onSongsChanged: () => void;
}

const hymnbook = hymnbookData as Hymnbook;
const quickMoments = ['Oração Inicial', 'Ofertas', 'Avisos', 'Palavra'];

function fromHymnbook(hymn: Hymnbook['musicas'][number]): SongChoice {
  return {
    id: `hymn-${hymn.numero}`,
    title: hymn.titulo,
    artist: hymn.autor ?? '',
    originalKey: hymn.tom ?? '',
    chordPro: '',
    bpm: null,
    youtubeUrl: '',
    spotifyUrl: '',
  };
}

function toItem(id: string, data: Record<string, unknown>, fallbackOrder: number): SetlistItem {
  const notes =
    typeof data.technicalNotes === 'object' && data.technicalNotes !== null
      ? data.technicalNotes as Record<string, unknown>
      : {};
  return {
    id,
    kind: data.kind === 'moment' ? 'moment' : 'song',
    songId: typeof data.songId === 'string' ? data.songId : '',
    title: typeof data.title === 'string' ? data.title : 'Item do roteiro',
    artist: typeof data.artist === 'string' ? data.artist : '',
    originalKey: typeof data.originalKey === 'string' ? data.originalKey : '',
    targetKey: typeof data.targetKey === 'string' ? data.targetKey : '',
    chordPro: typeof data.chordPro === 'string' ? data.chordPro : '',
    bpm: typeof data.bpm === 'number' ? data.bpm : null,
    youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : '',
    spotifyUrl: typeof data.spotifyUrl === 'string' ? data.spotifyUrl : '',
    duration: typeof data.duration === 'number' ? data.duration : 5,
    technicalNotes: {
      band: typeof notes.band === 'string' ? notes.band : '',
      audio: typeof notes.audio === 'string' ? notes.audio : '',
      media: typeof notes.media === 'string' ? notes.media : '',
    },
    order: typeof data.order === 'number' ? data.order : fallbackOrder,
  };
}

function startTimeLabel(startTime: string, elapsedMinutes: number) {
  const match = /^(\d{2}):(\d{2})$/.exec(startTime);
  if (!match) return startTime || '—';
  const totalMinutes = (Number(match[1]) * 60 + Number(match[2]) + elapsedMinutes) % (24 * 60);
  return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
}

function errorText(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O acesso ao roteiro foi negado. Confira as regras do Firestore para este ministério.';
  }
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
}

export function ServicePlanDetailPage({
  churchId,
  planId,
  planTitle,
  planTime,
  canManage,
  user,
  onSongsChanged,
}: ServicePlanDetailPageProps) {
  const [items, setItems] = useState<SetlistItem[]>([]);
  const [songs, setSongs] = useState<SongChoice[]>([]);
  const [search, setSearch] = useState('');
  const [selectedSource, setSelectedSource] = useState<'ministry' | 'hymnbook'>('ministry');
  const [selectedSongId, setSelectedSongId] = useState('');
  const [targetKey, setTargetKey] = useState('');
  const [duration, setDuration] = useState('4');
  const [bandNotes, setBandNotes] = useState('');
  const [audioNotes, setAudioNotes] = useState('');
  const [mediaNotes, setMediaNotes] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [stageOpen, setStageOpen] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const reload = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError('');
    Promise.all([
      getDocs(collection(db, 'churches', churchId, 'songs')),
      getDocs(collection(db, 'churches', churchId, 'servicePlans', planId, 'setlist')),
    ])
      .then(([songSnapshot, setlistSnapshot]) => {
        if (cancelled) return;
        setSongs(songSnapshot.docs.map((snapshot) => {
          const data = snapshot.data();
          return {
            id: snapshot.id,
            title: typeof data.title === 'string' ? data.title : 'Música sem título',
            artist: typeof data.artist === 'string' ? data.artist : '',
            originalKey: typeof data.originalKey === 'string' ? data.originalKey : '',
            chordPro: typeof data.chordPro === 'string' ? data.chordPro : '',
            bpm: typeof data.bpm === 'number' ? data.bpm : null,
            youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : '',
            spotifyUrl: typeof data.spotifyUrl === 'string' ? data.spotifyUrl : '',
          };
        }));
        setItems(setlistSnapshot.docs
          .map((snapshot, index) => toItem(snapshot.id, snapshot.data(), index))
          .sort((left, right) => left.order - right.order));
        setIsLoading(false);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(errorText(loadError));
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [churchId, planId, refreshToken]);

  const options = useMemo(() => {
    const source = selectedSource === 'ministry'
      ? songs
      : hymnbook.musicas.map(fromHymnbook);
    const term = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    return source.filter((song) =>
      !term || `${song.title} ${song.artist}`.normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR').includes(term),
    );
  }, [search, selectedSource, songs]);
  const selectedSong = options.find((song) => song.id === selectedSongId) ?? null;
  const nextOrder = Math.max(-1, ...items.map((item) => item.order)) + 1;

  async function saveItem(item: Omit<SetlistItem, 'id'>) {
    setIsSaving(true);
    setError('');
    try {
      const batch = writeBatch(db);
      const entryRef = doc(collection(db, 'churches', churchId, 'servicePlans', planId, 'setlist'));
      batch.set(entryRef, {
        ...item,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      if (item.kind === 'song') {
        batch.update(doc(db, 'churches', churchId, 'servicePlans', planId), {
          songsCount: increment(1),
        });
      }
      await batch.commit();
      reload();
      if (item.kind === 'song') onSongsChanged();
      setCopyMessage('');
      return true;
    } catch (saveError) {
      setError(errorText(saveError));
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  async function addSong(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSong) return;
    const hymnNumber = selectedSource === 'hymnbook'
      ? Number(selectedSong.id.slice('hymn-'.length))
      : null;
    const hymn = hymnNumber === null
      ? null
      : hymnbook.musicas.find((entry) => entry.numero === hymnNumber);
    if (selectedSource === 'hymnbook' && !hymn) {
      setError('Não foi possível localizar este cântico no hinário.');
      return;
    }
    const songChoice = hymn
      ? { ...selectedSong, chordPro: hymnToChordPro(hymn) }
      : selectedSong;
    const { id: songId, ...songData } = songChoice;
    const saved = await saveItem({
      ...songData,
      songId,
      kind: 'song',
      targetKey: targetKey.trim() || selectedSong.originalKey,
      duration: Math.max(1, Number(duration) || 4),
      technicalNotes: {
        band: bandNotes.trim(),
        audio: audioNotes.trim(),
        media: mediaNotes.trim(),
      },
      order: nextOrder,
    });
    if (!saved) return;
    setSelectedSongId('');
    setSearch('');
    setTargetKey('');
    setBandNotes('');
    setAudioNotes('');
    setMediaNotes('');
  }

  async function addMoment(title: string) {
    await saveItem({
      kind: 'moment',
      songId: '',
      title,
      artist: '',
      originalKey: '',
      targetKey: '',
      chordPro: '',
      bpm: null,
      youtubeUrl: '',
      spotifyUrl: '',
      duration: 5,
      technicalNotes: { band: '', audio: '', media: '' },
      order: nextOrder,
    });
  }

  async function removeItem(item: SetlistItem) {
    setIsSaving(true);
    setError('');
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'churches', churchId, 'servicePlans', planId, 'setlist', item.id));
      if (item.kind === 'song') {
        batch.update(doc(db, 'churches', churchId, 'servicePlans', planId), {
          songsCount: increment(-1),
        });
      }
      await batch.commit();
      reload();
      if (item.kind === 'song') onSongsChanged();
    } catch (removeError) {
      setError(errorText(removeError));
    } finally {
      setIsSaving(false);
    }
  }

  async function moveItem(itemIndex: number, direction: -1 | 1) {
    const destination = itemIndex + direction;
    if (destination < 0 || destination >= items.length) return;
    setIsSaving(true);
    setError('');
    try {
      const reordered = [...items];
      [reordered[itemIndex], reordered[destination]] = [reordered[destination], reordered[itemIndex]];
      const batch = writeBatch(db);
      reordered.forEach((item, index) => {
        batch.update(
          doc(db, 'churches', churchId, 'servicePlans', planId, 'setlist', item.id),
          { order: index },
        );
      });
      await batch.commit();
      setItems(reordered.map((item, index) => ({ ...item, order: index })));
    } catch (moveError) {
      setError(errorText(moveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function copyRepertoire() {
    const lines = [
      `🎶 ${planTitle}`,
      `🕒 Início às ${planTime}`,
      '',
      ...items.map((item, index) => {
        const time = startTimeLabel(planTime, items.slice(0, index).reduce((sum, entry) => sum + entry.duration, 0));
        if (item.kind === 'moment') return `${index + 1}. ${time} · ${item.title}`;
        const links = [item.youtubeUrl, item.spotifyUrl].filter(Boolean).join(' | ');
        return `${index + 1}. ${time} · ${item.title}${item.targetKey ? ` (${item.targetKey})` : ''}${links ? `\n   ${links}` : ''}`;
      }),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopyMessage('Repertório copiado para compartilhar no WhatsApp.');
      window.setTimeout(() => setCopyMessage(''), 2500);
    } catch {
      setCopyMessage('Não foi possível copiar o repertório neste navegador.');
    }
  }

  const elapsedMinutes = items.reduce((sum, item) => sum + item.duration, 0);
  const stageItems: StageCue[] = items.map((item) => ({
    id: item.id,
    type: item.kind,
    title: item.title,
    artist: item.artist,
    originalKey: item.originalKey,
    targetKey: item.targetKey,
    bpm: item.bpm ?? undefined,
    chordPro: item.chordPro,
    duration: item.duration,
    notes: [
      item.technicalNotes.band && `Banda: ${item.technicalNotes.band}`,
      item.technicalNotes.audio && `Áudio: ${item.technicalNotes.audio}`,
      item.technicalNotes.media && `Mídia: ${item.technicalNotes.media}`,
    ].filter(Boolean).join('\n'),
  }));

  return (
    <section className="service-plan-repertoire" aria-label="Repertório e roteiro do culto">
      <header className="service-plan-repertoire-heading">
        <div>
          <h3><Music2 size={16} /> Repertório &amp; Roteiro</h3>
          <p>Horários estimados a partir do início do culto às {planTime}.</p>
        </div>
        <div className="service-plan-setlist-actions">
          {!!items.length && (
            <button className="outline-button" onClick={() => void copyRepertoire()}>
              <Copy size={14} /> Copiar para WhatsApp
            </button>
          )}
          {items.some((item) => item.kind === 'song') && (
            <button className="primary-button" onClick={() => setStageOpen(true)}>
              <BookOpen size={14} /> Iniciar Culto
            </button>
          )}
        </div>
      </header>

      {error && <p className="form-message" role="alert">{error}</p>}
      {copyMessage && <p className="setlist-copy-status" role="status">{copyMessage}</p>}

      {isLoading ? (
        <div className="dashboard-empty-card"><p>Carregando roteiro…</p></div>
      ) : items.length ? (
        <ol className="service-plan-setlist">
          {items.map((item, index) => {
            const startTime = startTimeLabel(
              planTime,
              items.slice(0, index).reduce((sum, previous) => sum + previous.duration, 0),
            );
            return (
              <li className={`service-plan-setlist-item ${item.kind}`} key={item.id}>
                <span className="setlist-time">{startTime}</span>
                <span className="setlist-item-icon">{item.kind === 'song' ? <Music2 size={15} /> : <Clock3 size={15} />}</span>
                <div className="setlist-item-content">
                  <strong>{item.title}</strong>
                  {item.kind === 'song' && (
                    <span>{item.artist || 'Artista/autor não informado'}{item.targetKey ? ` · Tom ${item.targetKey}` : ''}{item.bpm ? ` · ${item.bpm} BPM` : ''}</span>
                  )}
                  {item.kind === 'moment' && <span>Momento do culto · {item.duration} min</span>}
                  {(item.technicalNotes.band || item.technicalNotes.audio || item.technicalNotes.media) && (
                    <small>
                      {[
                        item.technicalNotes.band && `Banda: ${item.technicalNotes.band}`,
                        item.technicalNotes.audio && `Áudio: ${item.technicalNotes.audio}`,
                        item.technicalNotes.media && `Mídia: ${item.technicalNotes.media}`,
                      ].filter(Boolean).join(' · ')}
                    </small>
                  )}
                </div>
                <span className="setlist-duration">{item.duration} min</span>
                {canManage && (
                  <div className="setlist-item-controls">
                    <button onClick={() => void moveItem(index, -1)} disabled={index === 0 || isSaving} aria-label={`Mover ${item.title} para cima`}><ArrowUp size={14} /></button>
                    <button onClick={() => void moveItem(index, 1)} disabled={index === items.length - 1 || isSaving} aria-label={`Mover ${item.title} para baixo`}><ArrowDown size={14} /></button>
                    <button onClick={() => void removeItem(item)} disabled={isSaving} aria-label={`Remover ${item.title}`}><Trash2 size={14} /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="setlist-empty-state">
          <span><Music2 size={18} /></span>
          <p>Nenhuma música ou momento adicionado a este culto.</p>
        </div>
      )}

      <p className="setlist-total-duration">Duração estimada: {Math.floor(elapsedMinutes / 60)}h {elapsedMinutes % 60}min</p>

      {canManage && (
        <div className="setlist-editor">
          <form className="setlist-add-song-form" onSubmit={(event) => void addSong(event)}>
            <h4><Plus size={15} /> Adicionar música</h4>
            <div className="setlist-source-tabs">
              <button type="button" className={selectedSource === 'ministry' ? 'active' : ''} onClick={() => { setSelectedSource('ministry'); setSelectedSongId(''); }}>Meu repertório</button>
              <button type="button" className={selectedSource === 'hymnbook' ? 'active' : ''} onClick={() => { setSelectedSource('hymnbook'); setSelectedSongId(''); }}>Hinário (516)</button>
            </div>
            <label className="search-field">
              <Search size={14} />
              <input value={search} onChange={(event) => { setSearch(event.target.value); setSelectedSongId(''); }} placeholder="Buscar música ou autor" aria-label="Buscar música para o culto" />
            </label>
            <label>Música
              <select
                required
                value={selectedSongId}
                onChange={(event) => {
                  setSelectedSongId(event.target.value);
                  const song = options.find((option) => option.id === event.target.value);
                  setTargetKey(song?.originalKey ?? '');
                }}
              >
                <option value="">Selecione uma música</option>
                {options.map((song) => <option value={song.id} key={song.id}>{song.title}{song.artist ? ` — ${song.artist}` : ''}</option>)}
              </select>
            </label>
            {selectedSong && (
              <>
                <div className="setlist-song-details">
                  <span>{selectedSong.originalKey ? `Tom original: ${selectedSong.originalKey}` : 'Tom original não informado'}</span>
                  {selectedSong.bpm && <span>{selectedSong.bpm} BPM</span>}
                  {selectedSource === 'hymnbook' && <span>Hinário SelahSet</span>}
                </div>
                <div className="setlist-song-fields">
                  <label>Tom do culto<input maxLength={8} value={targetKey} onChange={(event) => setTargetKey(event.target.value)} placeholder="Tom original" /></label>
                  <label>Duração (min)<input type="number" min="1" max="180" required value={duration} onChange={(event) => setDuration(event.target.value)} /></label>
                </div>
                <details className="setlist-technical-notes">
                  <summary>Notas técnicas por equipe (opcional)</summary>
                  <label>Banda<input maxLength={300} value={bandNotes} onChange={(event) => setBandNotes(event.target.value)} placeholder="Ex.: intro 2x, final livre" /></label>
                  <label>Áudio<input maxLength={300} value={audioNotes} onChange={(event) => setAudioNotes(event.target.value)} placeholder="Ex.: abrir retorno vocal" /></label>
                  <label>Mídia<input maxLength={300} value={mediaNotes} onChange={(event) => setMediaNotes(event.target.value)} placeholder="Ex.: preparar fundo do refrão" /></label>
                </details>
                <button className="primary-button" disabled={isSaving}><Plus size={14} /> {isSaving ? 'Adicionando…' : 'Adicionar ao roteiro'}</button>
              </>
            )}
          </form>

          <div className="service-plan-moments">
            <h4><AudioLines size={15} /> Momentos do culto</h4>
            <div>
              {quickMoments.map((moment) => (
                <button key={moment} onClick={() => void addMoment(moment)} disabled={isSaving}>
                  <Plus size={13} /> {moment}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      {!canManage && <p className="setlist-readonly-note">Apenas a liderança pode alterar este roteiro.</p>}

      {stageOpen && stageItems.length > 0 && (
        <StageMode items={stageItems} onClose={() => setStageOpen(false)} />
      )}
    </section>
  );
}

