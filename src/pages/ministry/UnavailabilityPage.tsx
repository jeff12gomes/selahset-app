import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { AlertTriangle, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { MinistryMembership } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';

type Unavailability = {
  id: string;
  memberId: string;
  memberName: string;
  date: string;
  period: string;
  reason: string;
};
type TeamMember = { id: string; name: string };

interface UnavailabilityPageProps {
  churchId: string;
  role: MinistryMembership['role'];
  user: User;
}

const periods = ['Dia todo', 'Manhã', 'Noite'];

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function displayDate(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(new Date(year, month - 1, day));
}

function errorText(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O acesso às indisponibilidades foi negado. Confira as regras do Firestore.';
  }
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
}

function isLeader(role: MinistryMembership['role']) {
  return role === 'owner' || role === 'lider' || role === 'admin';
}

export function UnavailabilityPage({ churchId, role, user }: UnavailabilityPageProps) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [period, setPeriod] = useState('Dia todo');
  const [reason, setReason] = useState('');
  const [unavailabilities, setUnavailabilities] = useState<Unavailability[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedDates, setSelectedDates] = useState<Set<string>>(() => new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const leader = isLeader(role);
  const reload = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    setSelectedDates(new Set());
    setSuccess('');
  }, [churchId, user.uid]);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError('');

    Promise.all([
      getDocs(collection(db, 'churches', churchId, 'unavailabilities')),
      getDocs(collection(db, 'churches', churchId, 'members')),
    ])
      .then(([unavailabilitySnapshot, memberSnapshot]) => {
        if (cancelled) return;
        setUnavailabilities(
          unavailabilitySnapshot.docs.map((snapshot) => {
            const data = snapshot.data();
            return {
              id: snapshot.id,
              memberId: typeof data.memberId === 'string' ? data.memberId : '',
              memberName: typeof data.memberName === 'string' ? data.memberName : '',
              date: typeof data.date === 'string' ? data.date : '',
              period: typeof data.period === 'string' ? data.period : 'Dia todo',
              reason: typeof data.reason === 'string' ? data.reason : '',
            };
          }),
        );
        setMembers(
          memberSnapshot.docs.map((snapshot) => {
            const data = snapshot.data();
            return {
              id: snapshot.id,
              name:
                (typeof data.name === 'string' && data.name) ||
                (typeof data.displayName === 'string' && data.displayName) ||
                'Integrante',
            };
          }),
        );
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
  }, [churchId, refreshToken]);

  const monthGrid = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const start = new Date(first);
    start.setDate(first.getDate() - first.getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return date;
    });
  }, [month]);

  const ownDays = useMemo(
    () =>
      new Map(
        unavailabilities
          .filter((entry) => entry.memberId === user.uid)
          .map((entry) => [entry.date, entry]),
      ),
    [unavailabilities, user.uid],
  );
  const todayKey = dayKey(new Date());
  const endDate = new Date();
  endDate.setDate(endDate.getDate() + 30);
  const endKey = dayKey(endDate);
  const upcoming = unavailabilities
    .filter((entry) => entry.date >= todayKey && entry.date <= endKey)
    .sort((left, right) => left.date.localeCompare(right.date));
  const ownEntries = unavailabilities
    .filter((entry) => entry.memberId === user.uid)
    .sort((left, right) => left.date.localeCompare(right.date));
  const memberNames = new Map(members.map((member) => [member.id, member.name]));

  function toggleSelectedDate(date: Date) {
    const dateValue = dayKey(date);
    if (ownDays.has(dateValue)) return;
    setError('');
    setSuccess('');
    setSelectedDates((current) => {
      const next = new Set(current);
      if (next.has(dateValue)) next.delete(dateValue);
      else next.add(dateValue);
      return next;
    });
  }

  async function saveUnavailabilities() {
    if (!selectedDates.size) return;
    setIsSaving(true);
    setError('');
    setSuccess('');
    try {
      const batch = writeBatch(db);
      const memberName = user.displayName?.trim() || user.email?.split('@')[0] || 'Integrante';
      for (const dateValue of selectedDates) {
        batch.set(doc(db, 'churches', churchId, 'unavailabilities', `${user.uid}_${dateValue}`), {
          memberId: user.uid,
          memberName,
          date: dateValue,
          period,
          reason: reason.trim(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setSelectedDates(new Set());
      setSuccess('Indisponibilidade salva com sucesso');
      reload();
    } catch (saveError) {
      setError(errorText(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteUnavailability(entry: Unavailability) {
    if (entry.memberId !== user.uid) return;
    setDeletingId(entry.id);
    setError('');
    setSuccess('');
    try {
      await deleteDoc(doc(db, 'churches', churchId, 'unavailabilities', entry.id));
      reload();
    } catch (deleteError) {
      setError(errorText(deleteError));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="unavailability-page">
      {error && (
        <div className="ministry-error" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button className="text-button" onClick={reload}>Tentar novamente</button>
        </div>
      )}
      {success && <div className="unavailability-success" role="status">{success}</div>}

      <header className="schedules-page-heading">
        <div>
          <span className="eyebrow">DISPONIBILIDADE DA EQUIPE</span>
          <h1>Indisponibilidades</h1>
          <p>Marque os dias em que você não poderá servir.</p>
        </div>
      </header>

      <section className="unavailability-calendar-card">
        <div className="unavailability-calendar-heading">
          <div>
            <h2>Minha indisponibilidade</h2>
            <p>Selecione uma ou mais datas; os bloqueios existentes podem ser apagados na lista abaixo.</p>
          </div>
          <div className="calendar-month-controls">
            <button
              className="icon-button"
              onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}
              aria-label="Mês anterior"
            >
              <ChevronLeft size={17} />
            </button>
            <strong>{new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(month)}</strong>
            <button
              className="icon-button"
              onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}
              aria-label="Próximo mês"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>

        <div className="unavailability-preferences">
          <label>
            Período
            <select value={period} onChange={(event) => setPeriod(event.target.value)}>
              {periods.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <label className="unavailability-reason">
            Motivo (opcional)
            <input
              maxLength={180}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ex.: viagem, compromisso familiar…"
            />
          </label>
          <span className="unavailability-legend"><i /> Bloqueado</span>
        </div>

        <div className="availability-calendar" role="grid" aria-label="Calendário de indisponibilidades">
          {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((weekday) => (
            <span className="calendar-weekday" role="columnheader" key={weekday}>{weekday}</span>
          ))}
          {monthGrid.map((date) => {
            const dateValue = dayKey(date);
            const blocked = ownDays.get(dateValue);
            const inMonth = date.getMonth() === month.getMonth();
            const isPast = dateValue < todayKey;
            return (
              <button
                className={[
                  'calendar-day',
                  inMonth ? '' : 'outside-month',
                  blocked ? 'blocked' : '',
                  selectedDates.has(dateValue) ? 'selected' : '',
                  dateValue === todayKey ? 'today' : '',
                  isPast ? 'past' : '',
                ].filter(Boolean).join(' ')}
                key={dateValue}
                onClick={() => toggleSelectedDate(date)}
                disabled={!inMonth || isPast || Boolean(blocked) || isSaving || isLoading}
                role="gridcell"
                aria-pressed={selectedDates.has(dateValue)}
                aria-label={`${dateValue}${blocked ? `, bloqueado: ${blocked.period}` : ''}${isPast ? ', data passada' : ''}`}
                title={blocked ? `${blocked.period}${blocked.reason ? ` · ${blocked.reason}` : ''}` : undefined}
              >
                <span>{date.getDate()}</span>
                {blocked && <i aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <p className="calendar-help">
          {isLoading
            ? 'Carregando calendário…'
            : 'Escolha o período e, se quiser, informe o motivo. Datas bloqueadas podem ser removidas pela lixeira.'}
        </p>
        <div className="unavailability-save-row">
          <span>
            {selectedDates.size
              ? `${selectedDates.size} ${selectedDates.size === 1 ? 'data selecionada' : 'datas selecionadas'}`
              : 'Selecione datas no calendário para continuar.'}
          </span>
          <button
            className="primary-button"
            onClick={() => void saveUnavailabilities()}
            disabled={!selectedDates.size || isSaving || isLoading}
          >
            {isSaving ? 'Salvando…' : 'Salvar Indisponibilidade'}
          </button>
        </div>
      </section>

      <section className="ministry-section team-unavailability-section">
        <div className="ministry-section-heading">
          <div>
            <h2>Minhas indisponibilidades</h2>
            <p>Somente você pode apagar os seus registros.</p>
          </div>
          <span className="team-unavailability-count">{ownEntries.length} registros</span>
        </div>
        {ownEntries.length ? (
          <div className="team-unavailability-list">
            {ownEntries.map((entry) => (
              <article key={entry.id}>
                <span className="unavailability-date">{displayDate(entry.date)}</span>
                <div className="team-unavailability-info">
                  <strong>{memberNames.get(entry.memberId) || entry.memberName || 'Integrante'}</strong>
                  <span>{entry.period}{entry.reason ? ` · ${entry.reason}` : ''}</span>
                </div>
                <button
                  className="icon-button remove-own-unavailability"
                  onClick={() => void deleteUnavailability(entry)}
                  disabled={deletingId === entry.id || isSaving}
                  aria-label={`Apagar indisponibilidade de ${displayDate(entry.date)}`}
                  title="Apagar"
                >
                  <Trash2 size={15} />
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="dashboard-empty-card">
            <p>{isLoading ? 'Carregando indisponibilidades…' : 'Você ainda não registrou indisponibilidades.'}</p>
          </div>
        )}
      </section>

      {leader && (
        <section className="ministry-section team-unavailability-section">
          <div className="ministry-section-heading">
            <div>
              <h2>Visão da equipe</h2>
              <p>Indisponibilidades registradas nos próximos 30 dias.</p>
            </div>
            <span className="team-unavailability-count">{upcoming.length} registros</span>
          </div>
          {upcoming.length ? (
            <div className="team-unavailability-list">
              {upcoming.map((entry) => (
                <article key={entry.id}>
                  <span className="unavailability-date">{displayDate(entry.date)}</span>
                  <span className="birthday-avatar">
                    {(memberNames.get(entry.memberId) ?? entry.memberName ?? 'I')
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((part) => part[0] ?? '')
                      .join('')
                      .toLocaleUpperCase('pt-BR')}
                  </span>
                  <div className="team-unavailability-info">
                    <strong>{memberNames.get(entry.memberId) || entry.memberName || 'Integrante'}</strong>
                    <span>{entry.period}{entry.reason ? ` · ${entry.reason}` : ''}</span>
                  </div>
                  {entry.memberId === user.uid && (
                    <button
                      className="icon-button remove-own-unavailability"
                      onClick={() => void deleteUnavailability(entry)}
                      disabled={deletingId === entry.id || isSaving}
                      aria-label={`Apagar indisponibilidade de ${displayDate(entry.date)}`}
                      title="Apagar"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="dashboard-empty-card">
              <p>{isLoading ? 'Carregando indisponibilidades…' : 'Nenhum bloqueio registrado para os próximos 30 dias.'}</p>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
