import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  query,
  type DocumentData,
} from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  Check,
  Copy,
  Music2,
  Pin,
  Plus,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { db } from '../../lib/firebase';
import type { MinistryMembership } from '../../contexts/AuthContext';
import { createInviteLink } from '../../lib/inviteLink';

type QuickAction = 'availability' | 'schedules' | 'birthdays';
type Member = {
  id: string;
  name: string;
  email: string;
  birthDate: string | null;
  unavailableDates: Date[];
};
type Announcement = {
  id: string;
  title: string;
  message: string;
  pinned: boolean;
  createdAt: Date | null;
};
type Schedule = {
  id: string;
  title: string;
  date: Date;
  role: string;
  response: string | null;
};
interface MinistryMetrics {
  schedules: number;
  songs: number;
  members: number;
}

interface MinistryHomePageProps {
  churchId: string;
  churchName: string;
  inviteCode: string | null;
  role: MinistryMembership['role'];
  user: User;
  ministries: MinistryMembership[];
  onSelectMinistry: (churchId: string) => void;
  onOpenUnavailability: () => void;
  onOpenOverview: () => void;
  quickAction: QuickAction | null;
  quickActionRequest: number;
  onQuickActionHandled: () => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string' || typeof value === 'number') {
    const date =
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(
            Number(value.slice(0, 4)),
            Number(value.slice(5, 7)) - 1,
            Number(value.slice(8, 10)),
          )
        : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value === 'object' && value !== null) {
    if ('toDate' in value && typeof value.toDate === 'function') {
      const date = value.toDate();
      return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
    }
    if ('seconds' in value && typeof value.seconds === 'number') {
      return new Date(value.seconds * 1000);
    }
  }
  return null;
}

function dateLabel(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(date);
}

function nameInitials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toLocaleUpperCase('pt-BR');
}

function getUnavailableDates(data: DocumentData, now: Date) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(startOfToday.getTime() + 30 * DAY_MS);
  const raw = data.unavailability ?? data.unavailabilities ?? data.unavailableDates ?? [];
  const entries = Array.isArray(raw) ? raw : [];

  return entries.flatMap((entry: unknown) => {
    const startValue =
      typeof entry === 'object' && entry !== null && 'startDate' in entry
        ? entry.startDate
        : typeof entry === 'object' && entry !== null && 'date' in entry
          ? entry.date
          : entry;
    const endValue =
      typeof entry === 'object' && entry !== null && 'endDate' in entry
        ? entry.endDate
        : startValue;
    const start = toDate(startValue);
    const finish = toDate(endValue);
    if (!start || !finish || finish < startOfToday || start > end) return [];

    const dates: Date[] = [];
    for (
      const date = new Date(Math.max(start.getTime(), startOfToday.getTime()));
      date <= finish && date <= end;
      date.setDate(date.getDate() + 1)
    ) {
      dates.push(new Date(date));
    }
    return dates;
  });
}

function getBirthdayDate(value: unknown) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [, month, day] = value.split('-').map(Number);
    return { day, month };
  }
  const date = toDate(value);
  return date ? { day: date.getDate(), month: date.getMonth() + 1 } : null;
}

function scheduleDate(data: DocumentData) {
  const date = toDate(data.data ?? data.date ?? data.startAt ?? data.startsAt ?? data.datetime);
  const time =
    (typeof data.horario === 'string' && data.horario) ||
    (typeof data.time === 'string' && data.time);
  if (date && time) {
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    if (match) date.setHours(Number(match[1]), Number(match[2]), 0, 0);
  }
  return date;
}

function scheduleTitle(data: DocumentData) {
  return (
    (typeof data.titulo === 'string' && data.titulo) ||
    (typeof data.title === 'string' && data.title) ||
    (typeof data.serviceName === 'string' && data.serviceName) ||
    (typeof data.eventName === 'string' && data.eventName) ||
    'Culto / evento'
  );
}

function firestoreMessage(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O acesso ao Firestore foi negado. Confira as regras deste ministério.';
  }
  return error instanceof Error
    ? `Não foi possível carregar os dados do ministério: ${error.message}`
    : 'Não foi possível carregar os dados do ministério. Tente novamente.';
}

export function MinistryHomePage({
  churchId,
  churchName,
  inviteCode,
  role,
  user,
  ministries,
  onSelectMinistry,
  onOpenUnavailability,
  onOpenOverview,
  quickAction,
  quickActionRequest,
  onQuickActionHandled,
}: MinistryHomePageProps) {
  const [metrics, setMetrics] = useState<Record<string, MinistryMetrics>>({});
  const [members, setMembers] = useState<Member[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [code, setCode] = useState<string | null>(inviteCode);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const [activeModal, setActiveModal] = useState<
    'availability' | 'schedules' | 'announcement' | null
  >(null);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [announcementPinned, setAnnouncementPinned] = useState(true);
  const [birthDate, setBirthDate] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const now = useMemo(() => new Date(), [refreshToken]);

  const reload = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    if (!quickAction) return;
    if (quickAction === 'availability' || quickAction === 'schedules' || quickAction === 'birthdays') {
      setActiveModal(quickAction === 'birthdays' ? null : quickAction);
      if (quickAction === 'birthdays') {
        document.getElementById('ministry-birthdays')?.scrollIntoView({ behavior: 'smooth' });
      }
    }
    onQuickActionHandled();
  }, [onQuickActionHandled, quickAction, quickActionRequest]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    const currentTime = new Date();

    async function loadDashboard() {
      const metricResults = await Promise.all(
        ministries.map(async (ministry) => {
          const [churchSnapshot, plansSnapshot, songsSnapshot, repertoireSnapshot, memberSnapshot] =
            await Promise.all([
              getDoc(doc(db, 'churches', ministry.id)),
              getDocs(collection(db, 'churches', ministry.id, 'servicePlans')),
              getDocs(collection(db, 'churches', ministry.id, 'songs')),
              getDocs(collection(db, 'churches', ministry.id, 'repertoire')),
              getDocs(collection(db, 'churches', ministry.id, 'members')),
            ]);
          const scheduleCount = plansSnapshot.docs.filter((plan) => {
            const date = scheduleDate(plan.data());
            return date !== null && date.getTime() >= currentTime.getTime();
          }).length;
          const churchMembers = churchSnapshot.exists()
            ? churchSnapshot.data().memberIds
            : null;

          return [
            ministry.id,
            {
              schedules: scheduleCount,
              songs:
                songsSnapshot.docs.filter((song) => song.data().active !== false).length ||
                repertoireSnapshot.size,
              members:
                memberSnapshot.size ||
                (Array.isArray(churchMembers) ? churchMembers.length : 0),
            },
          ] as const;
        }),
      );

      const [
        memberSnapshot,
        unavailabilitySnapshot,
        announcementSnapshot,
        userScheduleSnapshot,
        churchSnapshot,
      ] =
        await Promise.all([
          getDocs(collection(db, 'churches', churchId, 'members')),
          getDocs(collection(db, 'churches', churchId, 'unavailabilities')),
          getDocs(collection(db, 'churches', churchId, 'announcements')),
          getDocs(
            query(
              collection(db, 'churches', churchId, 'schedules'),
              where('memberId', '==', user.uid),
            ),
          ),
          getDoc(doc(db, 'churches', churchId)),
        ]);

      if (cancelled) return;
      const dashboardNow = new Date();
      const startOfToday = new Date(
        dashboardNow.getFullYear(),
        dashboardNow.getMonth(),
        dashboardNow.getDate(),
      );
      const endOfWindow = new Date(startOfToday.getTime() + 30 * DAY_MS);
      const nextMembers = memberSnapshot.docs.map((snapshot) => {
        const data = snapshot.data();
        const storedUnavailable = getUnavailableDates(data, dashboardNow);
        const collectionUnavailable = unavailabilitySnapshot.docs.flatMap((entry) => {
          const entryData = entry.data();
          const date = toDate(entryData.date);
          if (
            entryData.memberId !== snapshot.id ||
            !date ||
            date < startOfToday ||
            date > endOfWindow
          ) {
            return [];
          }
          return [date];
        });
        return {
          id: snapshot.id,
          name:
            (typeof data.name === 'string' && data.name) ||
            (typeof data.displayName === 'string' && data.displayName) ||
            'Integrante',
          email: typeof data.email === 'string' ? data.email : '',
          birthDate: typeof data.birthDate === 'string' ? data.birthDate : null,
          unavailableDates: [...storedUnavailable, ...collectionUnavailable],
        };
      });
      const nextAnnouncements = announcementSnapshot.docs
        .map((snapshot) => {
          const data = snapshot.data();
          return {
            id: snapshot.id,
            title: typeof data.title === 'string' ? data.title : 'Aviso',
            message: typeof data.message === 'string' ? data.message : '',
            pinned: data.pinned === true,
            createdAt: toDate(data.createdAt),
          };
        })
        .filter((announcement) => announcement.pinned)
        .sort(
          (left, right) =>
            (right.createdAt?.getTime() ?? 0) - (left.createdAt?.getTime() ?? 0),
        );
      const nextSchedules = userScheduleSnapshot.docs
        .flatMap((snapshot) => {
          const data = snapshot.data();
          const date = scheduleDate(data);
          if (!date || date < dashboardNow) return [];
          const responses =
            typeof data.responses === 'object' && data.responses !== null
              ? data.responses
              : {};
          return [
            {
              id: snapshot.id,
              title: scheduleTitle(data),
              date,
              role:
                (typeof data.role === 'string' && data.role) ||
                (typeof data.function === 'string' && data.function) ||
                'Integrante',
              response:
                (typeof data.response === 'string' && data.memberId === user.uid
                  ? data.response
                  : typeof responses[user.uid] === 'string'
                    ? responses[user.uid]
                    : null),
            },
          ];
        })
        .sort((left, right) => left.date.getTime() - right.date.getTime());
      const ownMember = nextMembers.find((member) => member.id === user.uid);
      const churchData = churchSnapshot.exists() ? churchSnapshot.data() : {};

      setMetrics(Object.fromEntries(metricResults));
      setMembers(nextMembers);
      setAnnouncements(nextAnnouncements);
      setSchedules(nextSchedules);
      setCode(
        (typeof churchData.inviteCode === 'string' && churchData.inviteCode) ||
          inviteCode ||
          null,
      );
      setBirthDate(ownMember?.birthDate ?? '');
      setIsLoading(false);
      setError(null);
    }

    void loadDashboard().catch((loadError: unknown) => {
      if (cancelled) return;
      setError(firestoreMessage(loadError));
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [churchId, inviteCode, ministries, refreshToken, user]);

  const unavailableMembers = members.filter((member) => member.unavailableDates.length > 0);
  const currentMetrics = metrics[churchId] ?? {
    schedules: 0,
    songs: 0,
    members: members.length,
  };
  const birthdays = members
    .map((member) => ({ member, birthday: getBirthdayDate(member.birthDate) }))
    .filter(
      (entry) =>
        entry.birthday?.month === now.getMonth() + 1,
    )
    .sort((left, right) => (left.birthday?.day ?? 0) - (right.birthday?.day ?? 0));
  const canPostAnnouncements =
    role === 'owner' || role === 'lider' || role === 'admin';

  async function handleCreateAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      await addDoc(collection(db, 'churches', churchId, 'announcements'), {
        title: announcementTitle.trim(),
        message: announcementMessage.trim(),
        pinned: announcementPinned,
        createdBy: user.uid,
        createdByName: user.displayName ?? user.email ?? 'Liderança',
        createdAt: serverTimestamp(),
      });
      setAnnouncementTitle('');
      setAnnouncementMessage('');
      setActiveModal(null);
      reload();
    } catch (saveError) {
      setError(firestoreMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleBirthdaySave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!birthDate) return;
    setIsSaving(true);
    setError(null);
    try {
      await setDoc(
        doc(db, 'churches', churchId, 'members', user.uid),
        {
          uid: user.uid,
          name: user.displayName ?? '',
          email: user.email ?? '',
          birthDate,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      reload();
    } catch (saveError) {
      setError(firestoreMessage(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleScheduleResponse(
    scheduleId: string,
    response: 'confirmed' | 'declined',
  ) {
    setError(null);
    try {
      await updateDoc(doc(db, 'churches', churchId, 'schedules', scheduleId), {
        [`responses.${user.uid}`]: response,
      });
      setSchedules((current) =>
        current.map((schedule) =>
          schedule.id === scheduleId ? { ...schedule, response } : schedule,
        ),
      );
    } catch (saveError) {
      setError(firestoreMessage(saveError));
    }
  }

  async function copyInvite() {
    if (!code) {
      setCopyMessage('O ministério ainda não possui código de convite.');
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      setCopyMessage('Código copiado!');
      window.setTimeout(() => setCopyMessage(''), 2200);
    } catch {
      setCopyMessage('Não foi possível copiar. Selecione e copie o código.');
    }
  }

  async function copyInviteLink() {
    if (!code) {
      setCopyMessage('O ministério ainda não possui código de convite.');
      return;
    }
    try {
      await setDoc(
        doc(db, 'churchInvites', code),
        { churchId, churchName },
        { merge: true },
      );
      await navigator.clipboard.writeText(createInviteLink(code));
      setCopyMessage('Link de convite copiado!');
      window.setTimeout(() => setCopyMessage(''), 2200);
    } catch (copyError) {
      setCopyMessage(
        copyError instanceof Error
          ? `Não foi possível copiar o link de convite: ${copyError.message}`
          : 'Não foi possível copiar o link de convite.',
      );
    }
  }

  function scrollToBirthdays() {
    document.getElementById('ministry-birthdays')?.scrollIntoView({ behavior: 'smooth' });
  }

  return (
    <div className="ministry-home">
      {error && (
        <div className="ministry-error" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button className="text-button" onClick={reload}>Tentar novamente</button>
        </div>
      )}

      <div className="ministry-page-heading">
        <div>
          <span className="eyebrow">VISÃO GERAL</span>
          <h1>Início</h1>
          <p>Seu ministério em harmonia, em um só lugar.</p>
        </div>
        <span className="today-label">
          <CalendarDays size={15} />
          {new Intl.DateTimeFormat('pt-BR', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }).format(now)}
        </span>
      </div>

      <section className="ministry-section">
        <div className="ministry-section-heading">
          <div>
            <h2>Meus Ministérios</h2>
            <p>Acompanhe os espaços aos quais você pertence.</p>
          </div>
        </div>
        <div className="dashboard-ministry-grid">
          {ministries.map((ministry) => {
            const ministryMetrics = metrics[ministry.id] ?? {
              schedules: 0,
              songs: 0,
              members: 0,
            };
            const isSelected = ministry.id === churchId;
            return (
              <button
                className={`dashboard-ministry-card ${isSelected ? 'selected' : ''}`}
                key={ministry.id}
                onClick={() => onSelectMinistry(ministry.id)}
                aria-current={isSelected ? 'true' : undefined}
              >
                <span className="dashboard-ministry-icon"><Music2 size={19} /></span>
                <strong>{ministry.name || churchName}</strong>
                <span className="dashboard-ministry-stats">
                  <span><CalendarDays size={13} /> {ministryMetrics.schedules} escalas</span>
                  <span><Music2 size={13} /> {ministryMetrics.songs} músicas</span>
                  <span><Users size={13} /> {ministryMetrics.members} membros</span>
                </span>
                {isSelected && <span className="active-ministry-tag">Ativo</span>}
              </button>
            );
          })}
          {ministries.length === 0 && (
            <div className="dashboard-empty-card">
              <p>Nenhum ministério vinculado à sua conta.</p>
            </div>
          )}
        </div>
      </section>

      <section className="dashboard-action-grid" aria-label="Ações rápidas">
        <button
          className="dashboard-alert-card"
          onClick={onOpenUnavailability}
          aria-label={`Ver ${unavailableMembers.length} integrantes indisponíveis nos próximos 30 dias`}
        >
          <span className="dashboard-action-icon"><AlertTriangle size={18} /></span>
          <span className="dashboard-action-copy">
            <small>INDISPONIBILIDADES · 30 DIAS</small>
            <strong>{isLoading ? '…' : unavailableMembers.length}</strong>
            <span>
              {unavailableMembers.length === 1
                ? 'integrante bloqueado'
                : 'integrantes bloqueados'}
            </span>
          </span>
          <ArrowRight size={17} />
        </button>
        <div className="dashboard-invite-card">
          <span className="dashboard-action-icon"><Users size={18} /></span>
          <span className="dashboard-action-copy">
            <small>MEU CÓDIGO DE CONVITE</small>
            <strong className="dashboard-invite-code">{code ?? 'Sem código'}</strong>
            <span>{copyMessage || 'Convide pessoas para seu ministério'}</span>
            <button
              className="invite-link-button"
              disabled={!code}
              onClick={() => void copyInviteLink()}
            >
              LINK CONVITE
            </button>
          </span>
          <button
            className="copy-invite-button"
            onClick={() => void copyInvite()}
            aria-label="Copiar código de convite"
            title="Copiar convite"
          >
            <Copy size={17} />
          </button>
        </div>
      </section>

      <section className="ministry-section">
        <div className="ministry-section-heading">
          <div>
            <h2>Avisos em destaque</h2>
            <p>Recados importantes da liderança.</p>
          </div>
          {canPostAnnouncements && (
            <button className="outline-button" onClick={() => setActiveModal('announcement')}>
              <Plus size={15} /> Novo Aviso
            </button>
          )}
        </div>
        {announcements.length > 0 ? (
          <div className="announcement-grid">
            {announcements.slice(0, 3).map((announcement) => (
              <article className="announcement-card" key={announcement.id}>
                <span className="announcement-pin"><Pin size={14} /> Em destaque</span>
                <h3>{announcement.title}</h3>
                <p>{announcement.message}</p>
                {announcement.createdAt && (
                  <time>{dateLabel(announcement.createdAt)}</time>
                )}
              </article>
            ))}
          </div>
        ) : (
          <div className="dashboard-empty-card announcement-empty">
            <span><Pin size={17} /></span>
            <p>Nenhum aviso em destaque</p>
            {canPostAnnouncements && (
              <button className="text-button" onClick={() => setActiveModal('announcement')}>
                Publicar o primeiro aviso
              </button>
            )}
          </div>
        )}
      </section>

      <section className="ministry-section">
        <div className="ministry-section-heading">
          <div>
            <h2>Minhas próximas escalas</h2>
            <p>Seus próximos compromissos no ministério.</p>
          </div>
          <span className="schedule-overview-count">{currentMetrics.schedules} futuras</span>
          <button className="text-button" onClick={onOpenOverview}>
            Ver panorama <ArrowRight size={14} />
          </button>
        </div>
        {schedules.length > 0 ? (
          <div className="upcoming-schedule-list">
            {schedules.slice(0, 4).map((schedule) => (
              <article className="upcoming-schedule" key={schedule.id}>
                <div className="schedule-date-badge">
                  <strong>{schedule.date.getDate()}</strong>
                  <span>
                    {new Intl.DateTimeFormat('pt-BR', { month: 'short' })
                      .format(schedule.date)
                      .replace('.', '')}
                  </span>
                </div>
                <div className="upcoming-schedule-info">
                  <strong>{schedule.title}</strong>
                  <span>{dateLabel(schedule.date)} · {schedule.role}</span>
                </div>
                <div className="schedule-response-actions">
                  {schedule.response === 'confirmed' ? (
                    <span className="response-confirmed"><Check size={14} /> Confirmado</span>
                  ) : schedule.response === 'declined' ? (
                    <span className="response-declined">Recusado</span>
                  ) : (
                    <>
                      <button
                        className="schedule-confirm-button"
                        onClick={() => void handleScheduleResponse(schedule.id, 'confirmed')}
                      >
                        Confirmar
                      </button>
                      <button
                        className="schedule-decline-button"
                        onClick={() => void handleScheduleResponse(schedule.id, 'declined')}
                      >
                        Recusar
                      </button>
                    </>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="dashboard-empty-card">
            <p>{isLoading ? 'Carregando escalas…' : 'Você não está em nenhuma escala por enquanto.'}</p>
          </div>
        )}
      </section>

      <section className="ministry-section" id="ministry-birthdays">
        <div className="ministry-section-heading">
          <div>
            <h2>Aniversariantes do mês</h2>
            <p>Um motivo a mais para celebrar em comunidade.</p>
          </div>
          <button className="text-button" onClick={scrollToBirthdays}>
            Este mês
          </button>
        </div>
        {birthdays.length > 0 ? (
          <div className="birthday-row">
            {birthdays.map(({ member, birthday }) => (
              <article className="birthday-person" key={member.id}>
                <span className="birthday-avatar">{nameInitials(member.name)}</span>
                <strong>{member.name}</strong>
                <span>Dia {birthday?.day}</span>
              </article>
            ))}
          </div>
        ) : (
          <div className="dashboard-empty-card">
            <p>{isLoading ? 'Carregando aniversariantes…' : 'Nenhum aniversariante cadastrado neste mês.'}</p>
          </div>
        )}
        {!birthDate && (
          <form className="birthday-form" onSubmit={(event) => void handleBirthdaySave(event)}>
            <label>
              Informe sua data de nascimento
              <input
                type="date"
                required
                value={birthDate}
                onChange={(event) => setBirthDate(event.target.value)}
              />
            </label>
            <button className="outline-button" disabled={isSaving || !birthDate}>
              {isSaving ? 'Salvando…' : 'Salvar data'}
            </button>
          </form>
        )}
      </section>

      {activeModal && (
        <div
          className="modal-backdrop ministry-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setActiveModal(null);
          }}
        >
          <section
            className="dialog-card ministry-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ministry-modal-title"
          >
            <button
              className="icon-button dialog-close"
              onClick={() => setActiveModal(null)}
              aria-label="Fechar"
            >
              <X size={18} />
            </button>
            {activeModal === 'availability' && (
              <>
                <span className="eyebrow">PRÓXIMOS 30 DIAS</span>
                <h2 id="ministry-modal-title">Indisponibilidades</h2>
                {unavailableMembers.length > 0 ? (
                  <div className="availability-list">
                    {unavailableMembers.map((member) => (
                      <article key={member.id}>
                        <span className="birthday-avatar">{nameInitials(member.name)}</span>
                        <div>
                          <strong>{member.name}</strong>
                          <span>
                            {member.unavailableDates
                              .map((date) =>
                                new Intl.DateTimeFormat('pt-BR', {
                                  day: '2-digit',
                                  month: 'short',
                                }).format(date),
                              )
                              .join(' · ')}
                          </span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p>Nenhum integrante registrou indisponibilidade nos próximos 30 dias.</p>
                )}
              </>
            )}
            {activeModal === 'schedules' && (
              <>
                <span className="eyebrow">PANORAMA</span>
                <h2 id="ministry-modal-title">Minhas próximas escalas</h2>
                {schedules.length > 0 ? (
                  <div className="availability-list">
                    {schedules.map((schedule) => (
                      <article key={schedule.id}>
                        <span className="schedule-date-badge">
                          <strong>{schedule.date.getDate()}</strong>
                        </span>
                        <div>
                          <strong>{schedule.title}</strong>
                          <span>{dateLabel(schedule.date)} · {schedule.role}</span>
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p>Você não está em nenhuma escala por enquanto.</p>
                )}
              </>
            )}
            {activeModal === 'announcement' && (
              <>
                <span className="eyebrow">COMUNICAÇÃO</span>
                <h2 id="ministry-modal-title">Novo aviso</h2>
                <form className="auth-form ministry-form" onSubmit={(event) => void handleCreateAnnouncement(event)}>
                  <label>
                    Título
                    <input
                      required
                      maxLength={100}
                      value={announcementTitle}
                      onChange={(event) => setAnnouncementTitle(event.target.value)}
                    />
                  </label>
                  <label>
                    Mensagem
                    <textarea
                      required
                      maxLength={2000}
                      rows={5}
                      value={announcementMessage}
                      onChange={(event) => setAnnouncementMessage(event.target.value)}
                    />
                  </label>
                  <label className="announcement-pin-toggle">
                    <input
                      type="checkbox"
                      checked={announcementPinned}
                      onChange={(event) => setAnnouncementPinned(event.target.checked)}
                    />
                    Fixar no topo
                  </label>
                  <button className="primary-button auth-submit" disabled={isSaving}>
                    {isSaving ? 'Publicando…' : 'Publicar aviso'}
                  </button>
                </form>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
