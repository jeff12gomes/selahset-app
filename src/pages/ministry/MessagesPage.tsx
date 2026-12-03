import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  BookOpen,
  CalendarDays,
  FileMusic,
  Link2,
  MessageSquareText,
  Music2,
  Pin,
  Plus,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import hymnbookData from '../../../data/hinario.json';
import type { MinistryMembership } from '../../contexts/AuthContext';
import { ChordProContent } from '../../components/ministry/ChordProContent';
import { StageMode, type StageCue } from '../../components/ministry/StageMode';
import { db } from '../../lib/firebase';
import { hymnToChordPro } from '../../lib/hymnbook';
import type { Hymnbook } from '../../types/hymn';

type AttachmentType = 'song' | 'servicePlan';
type PickerTab = 'songs' | 'hymns' | 'services';
type MessageAttachment = {
  type: AttachmentType;
  id: string;
  title: string;
  subtitle: string;
  date?: string;
  time?: string;
  originalKey?: string;
  bpm?: number | null;
  chordPro?: string;
  youtubeUrl?: string;
  spotifyUrl?: string;
  source?: 'ministry' | 'hymnbook';
};
type MinistryMessage = {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  text: string;
  pinned: boolean;
  attachment: MessageAttachment | null;
  createdAt: Date | null;
};
type SongOption = {
  id: string;
  title: string;
  artist: string;
  originalKey: string;
  bpm: number | null;
  chordPro: string;
  youtubeUrl: string;
  spotifyUrl: string;
};
type PlanOption = { id: string; title: string; date: string; time: string };

interface MessagesPageProps {
  churchId: string;
  churchName: string;
  role: MinistryMembership['role'];
  user: User;
  onOpenSchedule: (planId: string) => void;
}

const hymnbook = hymnbookData as Hymnbook;

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toLocaleUpperCase('pt-BR');
}

function normalizeText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
}

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  if (typeof value === 'string') {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)))
      : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function messageTime(date: Date | null) {
  if (!date) return 'Agora';
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(date);
}

function isLeader(role: MinistryMembership['role'] | string) {
  return role === 'owner' || role === 'lider' || role === 'admin';
}

function firestoreError(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O acesso às mensagens foi negado. Confira as regras do Firestore para este ministério.';
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('unavailable')
  ) {
    return 'Não foi possível conectar ao canal de mensagens. Verifique a rede e tente novamente.';
  }
  return error instanceof Error ? error.message : 'Não foi possível carregar as mensagens.';
}

function readAttachment(value: unknown): MessageAttachment | null {
  if (typeof value !== 'object' || value === null || !('type' in value) || !('id' in value) || !('title' in value)) {
    return null;
  }
  const data = value as Record<string, unknown>;
  if (data.type !== 'song' && data.type !== 'servicePlan') return null;
  return {
    type: data.type,
    id: typeof data.id === 'string' ? data.id : '',
    title: typeof data.title === 'string' ? data.title : 'Anexo',
    subtitle: typeof data.subtitle === 'string' ? data.subtitle : '',
    date: typeof data.date === 'string' ? data.date : undefined,
    time: typeof data.time === 'string' ? data.time : undefined,
    originalKey: typeof data.originalKey === 'string' ? data.originalKey : undefined,
    bpm: typeof data.bpm === 'number' ? data.bpm : null,
    chordPro: typeof data.chordPro === 'string' ? data.chordPro : undefined,
    youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : undefined,
    spotifyUrl: typeof data.spotifyUrl === 'string' ? data.spotifyUrl : undefined,
    source: data.source === 'hymnbook' ? 'hymnbook' : 'ministry',
  };
}

function readMessage(id: string, data: Record<string, unknown>): MinistryMessage {
  return {
    id,
    senderId: typeof data.senderId === 'string' ? data.senderId : '',
    senderName: typeof data.senderName === 'string' ? data.senderName : 'Integrante',
    senderRole: typeof data.senderRole === 'string' ? data.senderRole : 'member',
    text: typeof data.text === 'string' ? data.text : '',
    pinned: data.pinned === true,
    attachment: readAttachment(data.attachment),
    createdAt: toDate(data.createdAt),
  };
}

function messageStorageKey(uid: string, churchId: string) {
  return `selahset-messages-last-read:${uid}:${churchId}`;
}

function planDate(data: Record<string, unknown>) {
  const date = toDate(data.data ?? data.date);
  return date ? dayKey(date) : '';
}

export function MessagesPage({
  churchId,
  churchName,
  role,
  user,
  onOpenSchedule,
}: MessagesPageProps) {
  const [messages, setMessages] = useState<MinistryMessage[]>([]);
  const [teamCount, setTeamCount] = useState(0);
  const [songs, setSongs] = useState<SongOption[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [activeFilter, setActiveFilter] = useState<'all' | 'pinned'>('all');
  const [pickerTab, setPickerTab] = useState<PickerTab>('songs');
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [attachmentDraft, setAttachmentDraft] = useState<MessageAttachment | null>(null);
  const [songPreview, setSongPreview] = useState<MessageAttachment | null>(null);
  const [stageOpen, setStageOpen] = useState(false);
  const [text, setText] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const conversationRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const leader = isLeader(role);

  useEffect(() => {
    let cancelled = false;
    setError('');
    Promise.all([
      getDocs(collection(db, 'churches', churchId, 'members')),
      getDocs(collection(db, 'churches', churchId, 'songs')),
      getDocs(collection(db, 'churches', churchId, 'servicePlans')),
    ])
      .then(([membersSnapshot, songsSnapshot, plansSnapshot]) => {
        if (cancelled) return;
        setTeamCount(membersSnapshot.size);
        setSongs(songsSnapshot.docs
          .filter((snapshot) => snapshot.data().active !== false)
          .map((snapshot) => {
            const data = snapshot.data();
            return {
              id: snapshot.id,
              title: typeof data.title === 'string' ? data.title : 'Música sem título',
              artist: typeof data.artist === 'string' ? data.artist : '',
              originalKey: typeof data.originalKey === 'string' ? data.originalKey : '',
              bpm: typeof data.bpm === 'number' ? data.bpm : null,
              chordPro: typeof data.chordPro === 'string' ? data.chordPro : '',
              youtubeUrl: typeof data.youtubeUrl === 'string' ? data.youtubeUrl : '',
              spotifyUrl: typeof data.spotifyUrl === 'string' ? data.spotifyUrl : '',
            };
          }));
        const today = dayKey(new Date());
        setPlans(plansSnapshot.docs.flatMap((snapshot) => {
          const data = snapshot.data();
          const date = planDate(data);
          if (!date || date < today) return [];
          return [{
            id: snapshot.id,
            title:
              (typeof data.titulo === 'string' && data.titulo) ||
              (typeof data.title === 'string' && data.title) ||
              'Culto / evento',
            date,
            time:
              (typeof data.horario === 'string' && data.horario) ||
              (typeof data.time === 'string' && data.time) ||
              '—',
          }];
        }).sort((left, right) => left.date.localeCompare(right.date) || left.time.localeCompare(right.time)));
      })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(firestoreError(loadError));
      });

    return () => {
      cancelled = true;
    };
  }, [churchId]);

  useEffect(() => {
    setIsLoading(true);
    setError('');
    const messagesQuery = query(
      collection(db, 'churches', churchId, 'messages'),
      orderBy('createdAt', 'asc'),
    );
    return onSnapshot(
      messagesQuery,
      (snapshot) => {
        const nextMessages = snapshot.docs.map((message) =>
          readMessage(message.id, message.data()),
        );
        setMessages(nextMessages);
        setIsLoading(false);

        const latestAt = nextMessages[nextMessages.length - 1]?.createdAt?.getTime();
        if (latestAt) {
          localStorage.setItem(messageStorageKey(user.uid, churchId), String(latestAt));
        }
      },
      (snapshotError) => {
        setError(firestoreError(snapshotError));
        setIsLoading(false);
      },
    );
  }, [churchId, user.uid]);

  const visibleMessages = useMemo(() => {
    const filtered = activeFilter === 'pinned'
      ? messages.filter((message) => message.pinned)
      : messages;
    return [...filtered].sort((left, right) => {
      if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
      return (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0);
    });
  }, [activeFilter, messages]);

  const filteredSongs = useMemo(() => {
    const term = normalizeText(pickerSearch.trim());
    return songs.filter((song) =>
      !term || normalizeText(`${song.title} ${song.artist}`).includes(term),
    );
  }, [pickerSearch, songs]);
  const filteredHymns = useMemo(() => {
    const term = normalizeText(pickerSearch.trim());
    return hymnbook.musicas.filter((hymn) =>
      !term || normalizeText(`${hymn.numero} ${hymn.titulo} ${hymn.autor ?? ''}`).includes(term),
    );
  }, [pickerSearch]);
  const filteredPlans = useMemo(() => {
    const term = normalizeText(pickerSearch.trim());
    return plans.filter((plan) =>
      !term || normalizeText(`${plan.title} ${plan.date} ${plan.time}`).includes(term),
    );
  }, [pickerSearch, plans]);

  useEffect(() => {
    const container = conversationRef.current;
    if (container) container.scrollTop = container.scrollHeight;
  }, [visibleMessages]);

  async function sendMessage(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const messageText = text.trim();
    if ((!messageText && !attachmentDraft) || isSending) return;
    setIsSending(true);
    setError('');
    try {
      await addDoc(collection(db, 'churches', churchId, 'messages'), {
        senderId: user.uid,
        senderName: user.displayName ?? user.email ?? 'Integrante',
        senderRole: role ?? 'member',
        text: messageText,
        attachment: attachmentDraft,
        pinned: false,
        createdAt: serverTimestamp(),
      });
      setText('');
      setAttachmentDraft(null);
    } catch (sendError) {
      setError(firestoreError(sendError));
    } finally {
      setIsSending(false);
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  async function togglePinned(message: MinistryMessage) {
    setError('');
    try {
      await updateDoc(doc(db, 'churches', churchId, 'messages', message.id), {
        pinned: !message.pinned,
        pinnedBy: user.uid,
        pinnedAt: !message.pinned ? serverTimestamp() : null,
      });
    } catch (pinError) {
      setError(firestoreError(pinError));
    }
  }

  async function deleteMessage(message: MinistryMessage) {
    if (!leader && message.senderId !== user.uid) return;
    setError('');
    try {
      await deleteDoc(doc(db, 'churches', churchId, 'messages', message.id));
    } catch (deleteError) {
      setError(firestoreError(deleteError));
    }
  }

  function selectSong(song: SongOption) {
    setAttachmentDraft({
      type: 'song',
      id: song.id,
      title: song.title,
      subtitle: song.artist || 'Repertório do ministério',
      originalKey: song.originalKey,
      bpm: song.bpm,
      chordPro: song.chordPro,
      youtubeUrl: song.youtubeUrl,
      spotifyUrl: song.spotifyUrl,
      source: 'ministry',
    });
    setPickerOpen(false);
    setPickerSearch('');
    composerRef.current?.focus();
  }

  function selectHymn(hymn: Hymnbook['musicas'][number]) {
    setAttachmentDraft({
      type: 'song',
      id: `hymn-${hymn.numero}`,
      title: hymn.titulo,
      subtitle: `${hymn.autor || 'Hinário SelahSet'} · ${hymn.secao === 'hino' ? 'Hino' : 'Cântico'} ${hymn.numero}`,
      originalKey: hymn.tom ?? '',
      chordPro: hymnToChordPro(hymn),
      source: 'hymnbook',
    });
    setPickerOpen(false);
    setPickerSearch('');
    composerRef.current?.focus();
  }

  function selectPlan(plan: PlanOption) {
    setAttachmentDraft({
      type: 'servicePlan',
      id: plan.id,
      title: plan.title,
      subtitle: 'Culto / escala',
      date: plan.date,
      time: plan.time,
    });
    setPickerOpen(false);
    setPickerSearch('');
    composerRef.current?.focus();
  }

  function openAttachment(attachment: MessageAttachment) {
    if (attachment.type === 'servicePlan') {
      onOpenSchedule(attachment.id);
      return;
    }
    setSongPreview(attachment);
  }

  function attachmentLabel(attachment: MessageAttachment) {
    return attachment.type === 'servicePlan' ? 'Culto / escala' : 'Música';
  }

  const stageCue: StageCue | null = songPreview
    ? {
        id: songPreview.id,
        type: 'song',
        title: songPreview.title,
        artist: songPreview.subtitle,
        originalKey: songPreview.originalKey,
        targetKey: songPreview.originalKey,
        bpm: songPreview.bpm ?? undefined,
        chordPro: songPreview.chordPro ?? '',
      }
    : null;

  return (
    <div className="messages-page">
      {error && (
        <div className="ministry-error messages-error" role="alert">
          <MessageSquareText size={16} />
          <span>{error}</span>
          <button className="text-button" onClick={() => setError('')}>Fechar</button>
        </div>
      )}
      <header className="messages-heading">
        <div>
          <span className="eyebrow">CANAL DO MINISTÉRIO</span>
          <h1>Mensagens</h1>
          <p>{churchName} <span>·</span> {teamCount} {teamCount === 1 ? 'integrante' : 'integrantes'}</p>
        </div>
        <div className="messages-filter" role="group" aria-label="Filtrar mensagens">
          <button className={activeFilter === 'all' ? 'active' : ''} onClick={() => setActiveFilter('all')}>
            Todas
          </button>
          <button className={activeFilter === 'pinned' ? 'active' : ''} onClick={() => setActiveFilter('pinned')}>
            <Pin size={13} /> Fixadas / Avisos
          </button>
        </div>
      </header>

      <section className="messages-conversation" aria-label="Conversa da equipe">
        <div className="messages-feed" ref={conversationRef} aria-live="polite">
          {isLoading ? (
            <div className="messages-empty-state"><span className="messages-empty-icon"><MessageSquareText size={23} /></span><p>Carregando conversa…</p></div>
          ) : visibleMessages.length ? (
            <div className="messages-list">
              {visibleMessages.map((message) => {
                const ownMessage = message.senderId === user.uid;
                const canDelete = leader || ownMessage;
                return (
                  <article className={`message-row ${ownMessage ? 'own' : ''}`} key={message.id}>
                    {!ownMessage && (
                      <span className="message-avatar" aria-hidden="true">{initials(message.senderName)}</span>
                    )}
                    <div className="message-body">
                      <div className="message-meta">
                        <strong>{message.senderName}</strong>
                        {isLeader(message.senderRole) && <span className="message-leader-tag">Líder</span>}
                        <time dateTime={message.createdAt?.toISOString()}>{messageTime(message.createdAt)}</time>
                        {message.pinned && <span className="message-pinned-label"><Pin size={11} /> Fixada</span>}
                        {(leader || canDelete) && (
                          <span className="message-actions">
                            {leader && (
                              <button onClick={() => void togglePinned(message)} aria-label={message.pinned ? 'Desafixar mensagem' : 'Fixar mensagem no topo'}>
                                <Pin size={13} />
                              </button>
                            )}
                            {canDelete && (
                              <button onClick={() => void deleteMessage(message)} aria-label="Excluir mensagem">
                                <Trash2 size={13} />
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                      <div className="message-bubble">
                        {message.text && <p>{message.text}</p>}
                        {message.attachment && (
                          <button
                            className={`message-attachment-card ${message.attachment.type}`}
                            onClick={() => openAttachment(message.attachment!)}
                          >
                            <span className="message-attachment-icon">
                              {message.attachment.type === 'song' ? <Music2 size={16} /> : <CalendarDays size={16} />}
                            </span>
                            <span className="message-attachment-copy">
                              <small>{attachmentLabel(message.attachment)}</small>
                              <strong>{message.attachment.title}</strong>
                              <span>
                                {message.attachment.type === 'servicePlan'
                                  ? `${message.attachment.date ?? ''}${message.attachment.time ? ` · ${message.attachment.time}` : ''}`
                                  : `${message.attachment.subtitle}${message.attachment.originalKey ? ` · Tom ${message.attachment.originalKey}` : ''}`}
                              </span>
                            </span>
                            <Link2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                    {ownMessage && (
                      <span className="message-avatar own-avatar" aria-hidden="true">{initials(message.senderName)}</span>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="messages-empty-state">
              <span className="messages-empty-icon"><MessageSquareText size={23} /></span>
              <h2>{activeFilter === 'pinned' ? 'Nenhuma mensagem fixada' : 'Nenhuma mensagem encontrada'}</h2>
              <p>{activeFilter === 'pinned' ? 'Avisos fixados pela liderança aparecerão aqui.' : 'Inicie uma conversa com a equipe!'}</p>
            </div>
          )}
        </div>

        <form className="messages-composer" onSubmit={(event) => void sendMessage(event)}>
          {attachmentDraft && (
            <div className="message-attachment-draft">
              <span>{attachmentDraft.type === 'song' ? <Music2 size={14} /> : <CalendarDays size={14} />}</span>
              <strong>{attachmentDraft.title}</strong>
              <small>{attachmentDraft.type === 'servicePlan' ? `${attachmentDraft.date} · ${attachmentDraft.time}` : attachmentDraft.subtitle}</small>
              <button type="button" onClick={() => setAttachmentDraft(null)} aria-label="Remover anexo"><X size={14} /></button>
            </div>
          )}
          <button
            type="button"
            className="message-attach-button"
            onClick={() => { setPickerSearch(''); setPickerOpen(true); }}
            aria-label="Anexar música ou culto"
            title="Anexar música ou culto"
          >
            <Plus size={19} />
          </button>
          <textarea
            ref={composerRef}
            rows={1}
            maxLength={3000}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Digite aqui..."
            aria-label="Digite uma mensagem"
          />
          <button className="message-send-button" disabled={isSending || (!text.trim() && !attachmentDraft)}>
            <Send size={16} /> <span>{isSending ? 'Enviando…' : 'Enviar'}</span>
          </button>
          <small className="messages-enter-hint">Enter para enviar · Shift+Enter para nova linha</small>
        </form>
      </section>

      {pickerOpen && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setPickerOpen(false)}>
          <section className="dialog-card ministry-modal message-picker-modal" role="dialog" aria-modal="true" aria-labelledby="message-picker-title">
            <button className="icon-button dialog-close" onClick={() => setPickerOpen(false)} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">ANEXO RÁPIDO</span>
            <h2 id="message-picker-title">Vincular à mensagem</h2>
            <div className="message-picker-tabs">
              <button className={pickerTab === 'songs' ? 'active' : ''} onClick={() => setPickerTab('songs')}><Music2 size={14} /> Repertório</button>
              <button className={pickerTab === 'hymns' ? 'active' : ''} onClick={() => setPickerTab('hymns')}><FileMusic size={14} /> Hinário</button>
              <button className={pickerTab === 'services' ? 'active' : ''} onClick={() => setPickerTab('services')}><CalendarDays size={14} /> Cultos</button>
            </div>
            <label className="search-field message-picker-search">
              <Search size={15} />
              <input value={pickerSearch} onChange={(event) => setPickerSearch(event.target.value)} placeholder="Buscar música, culto ou data" aria-label="Buscar anexo" />
            </label>
            <div className="message-picker-results">
              {pickerTab === 'songs' && filteredSongs.map((song) => (
                <button key={song.id} onClick={() => selectSong(song)}>
                  <span className="message-attachment-icon"><Music2 size={15} /></span>
                  <span><strong>{song.title}</strong><small>{song.artist || 'Repertório do ministério'}{song.originalKey ? ` · Tom ${song.originalKey}` : ''}</small></span>
                  <Plus size={15} />
                </button>
              ))}
              {pickerTab === 'hymns' && filteredHymns.map((hymn) => (
                <button key={hymn.numero} onClick={() => selectHymn(hymn)}>
                  <span className="message-attachment-icon"><FileMusic size={15} /></span>
                  <span><strong>{hymn.titulo}</strong><small>{hymn.autor || 'Hinário SelahSet'} · {hymn.secao === 'hino' ? 'Hino' : 'Cântico'} {hymn.numero}</small></span>
                  <Plus size={15} />
                </button>
              ))}
              {pickerTab === 'services' && filteredPlans.map((plan) => (
                <button key={plan.id} onClick={() => selectPlan(plan)}>
                  <span className="message-attachment-icon"><CalendarDays size={15} /></span>
                  <span><strong>{plan.title}</strong><small>{plan.date} · {plan.time}</small></span>
                  <Plus size={15} />
                </button>
              ))}
              {((pickerTab === 'songs' && !filteredSongs.length) ||
                (pickerTab === 'hymns' && !filteredHymns.length) ||
                (pickerTab === 'services' && !filteredPlans.length)) && (
                <p className="message-picker-empty">
                  {pickerTab === 'songs' && !songs.length
                    ? 'Nenhuma música cadastrada no repertório.'
                    : pickerTab === 'services' && !plans.length
                      ? 'Nenhum culto futuro encontrado.'
                      : 'Nenhum resultado para esta busca.'}
                </p>
              )}
            </div>
          </section>
        </div>
      )}

      {songPreview && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSongPreview(null)}>
          <section className="dialog-card message-song-preview" role="dialog" aria-modal="true" aria-labelledby="message-song-preview-title">
            <button className="icon-button dialog-close" onClick={() => setSongPreview(null)} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">{songPreview.source === 'hymnbook' ? 'HINÁRIO SELAHSET' : 'REPERTÓRIO DO MINISTÉRIO'}</span>
            <h2 id="message-song-preview-title">{songPreview.title}</h2>
            <p>{songPreview.subtitle}{songPreview.originalKey ? ` · Tom ${songPreview.originalKey}` : ''}{songPreview.bpm ? ` · ${songPreview.bpm} BPM` : ''}</p>
            <div className="message-song-preview-lyrics">
              {songPreview.chordPro
                ? <ChordProContent value={songPreview.chordPro} />
                : <p>Esta música não possui letra ou cifra cadastrada.</p>}
            </div>
            {songPreview.chordPro && (
              <button className="primary-button" onClick={() => setStageOpen(true)}><BookOpen size={15} /> Modo Palco</button>
            )}
          </section>
        </div>
      )}
      {stageOpen && stageCue && <StageMode items={[stageCue]} onClose={() => setStageOpen(false)} />}
    </div>
  );
}
