import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  collection,
  doc,
  getDocs,
  runTransaction,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertTriangle,
  AudioLines,
  CalendarDays,
  Check,
  Clock3,
  Copy,
  MessageSquare,
  Music2,
  Plus,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { db } from '../../lib/firebase';
import type { MinistryMembership } from '../../contexts/AuthContext';
import { ServicePlanDetailPage } from './ServicePlanDetailPage';

const instrumentRoles = [
  'Ministro',
  'Vocalista',
  'Violão',
  'Guitarra',
  'Baixo',
  'Bateria',
  'Teclado',
  'Mesa de som',
  'Mídia/Projeção',
];

type ScheduleTab = 'upcoming' | 'past';
type ServicePlan = {
  id: string;
  title: string;
  date: string;
  time: string;
  notes: string;
  songsCount: number;
  notesCount: number;
};
type Assignment = {
  id: string;
  servicePlanId: string;
  memberId: string;
  memberName: string;
  role: string;
  response: string;
  responseReason: string;
};
type TeamMember = { id: string; name: string; email: string };
type Unavailability = {
  memberId: string;
  date: string;
  period: string;
  reason: string;
};
type ScheduleTemplate = {
  id: string;
  title: string;
  items: Array<{ kind: 'song' | 'moment'; title: string; duration: number }>;
};

interface SchedulesPageProps {
  churchId: string;
  role: MinistryMembership['role'];
  user: User;
  onOpenOverview: () => void;
  initialPlanId?: string | null;
  onInitialPlanOpened?: () => void;
}

function dayKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'object' && value !== null) {
    if ('toDate' in value && typeof value.toDate === 'function') {
      const parsed = value.toDate();
      return parsed instanceof Date && !Number.isNaN(parsed.getTime()) ? parsed : null;
    }
    if ('seconds' in value && typeof value.seconds === 'number') {
      return new Date(value.seconds * 1000);
    }
  }
  return null;
}

function dateLabel(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function planDateTime(plan: ServicePlan) {
  const date = parseDate(plan.date);
  const match = /^(\d{2}):(\d{2})$/.exec(plan.time);
  if (date && match) date.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return date;
}

function isUnavailableAtTime(entry: Unavailability, time: string) {
  if (entry.period === 'Dia todo') return true;
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return true;
  const hour = Number(match[1]);
  if (entry.period === 'Manhã') return hour < 12;
  if (entry.period === 'Noite') return hour >= 17;
  return true;
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? '')
    .join('')
    .toLocaleUpperCase('pt-BR');
}

function errorText(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    String(error.code).includes('permission-denied')
  ) {
    return 'O acesso às escalas foi negado. Verifique as regras do Firestore para este ministério.';
  }
  return error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
}

function isLeader(role: MinistryMembership['role']) {
  return role === 'owner' || role === 'lider' || role === 'admin';
}

export function SchedulesPage({
  churchId,
  role,
  user,
  onOpenOverview,
  initialPlanId,
  onInitialPlanOpened,
}: SchedulesPageProps) {
  const [plans, setPlans] = useState<ServicePlan[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [unavailabilities, setUnavailabilities] = useState<Unavailability[]>([]);
  const [customRoles, setCustomRoles] = useState<string[]>([]);
  const [templates, setTemplates] = useState<ScheduleTemplate[]>([]);
  const [activeTab, setActiveTab] = useState<ScheduleTab>('upcoming');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(dayKey(new Date()));
  const [time, setTime] = useState('19:00');
  const [notes, setNotes] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [selectedRole, setSelectedRole] = useState(instrumentRoles[0]);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [copyMessage, setCopyMessage] = useState('');
  const [decliningAssignmentId, setDecliningAssignmentId] = useState<string | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const leader = isLeader(role);
  const today = dayKey(new Date());
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) ?? null;
  const roleOptions = useMemo(
    () => [...new Set([
      ...instrumentRoles,
      ...customRoles,
      ...assignments.map((assignment) => assignment.role).filter(Boolean),
    ])],
    [assignments, customRoles],
  );

  const reload = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError('');

    async function loadSchedules() {
      const [
        plansSnapshot,
        assignmentsSnapshot,
        membersSnapshot,
        unavailableSnapshot,
        rolesSnapshot,
        templatesSnapshot,
      ] =
        await Promise.all([
          getDocs(collection(db, 'churches', churchId, 'servicePlans')),
          getDocs(collection(db, 'churches', churchId, 'schedules')),
          getDocs(collection(db, 'churches', churchId, 'members')),
          getDocs(collection(db, 'churches', churchId, 'unavailabilities')),
          getDocs(collection(db, 'churches', churchId, 'roles')),
          getDocs(collection(db, 'churches', churchId, 'templates')),
        ]);
      if (cancelled) return;

      setCustomRoles(rolesSnapshot.docs.flatMap((snapshot) => {
        const name = snapshot.data().name;
        return typeof name === 'string' && name.trim() && !instrumentRoles.includes(name)
          ? [name.trim()]
          : [];
      }));
      setTemplates(templatesSnapshot.docs.map((snapshot) => {
        const data = snapshot.data();
        return {
          id: snapshot.id,
          title: typeof data.title === 'string' ? data.title : 'Modelo sem título',
          items: Array.isArray(data.items)
            ? data.items.flatMap((item) => {
                if (typeof item !== 'object' || item === null) return [];
                const templateItem = item as Record<string, unknown>;
                if (typeof templateItem.title !== 'string' || !templateItem.title.trim()) return [];
                return [{
                  kind: templateItem.kind === 'song' ? 'song' as const : 'moment' as const,
                  title: templateItem.title,
                  duration:
                    typeof templateItem.duration === 'number' && templateItem.duration > 0
                      ? templateItem.duration
                      : 5,
                }];
              })
            : [],
        };
      }));
      setPlans(
        plansSnapshot.docs
          .map((snapshot) => {
            const data = snapshot.data();
            const dateValue = parseDate(data.data ?? data.date);
            return {
              id: snapshot.id,
              title:
                (typeof data.titulo === 'string' && data.titulo) ||
                (typeof data.title === 'string' && data.title) ||
                'Culto / evento',
              date: dateValue ? dayKey(dateValue) : '',
              time:
                (typeof data.horario === 'string' && data.horario) ||
                (typeof data.time === 'string' && data.time) ||
                '—',
              notes:
                (typeof data.observacoes === 'string' && data.observacoes) ||
                (typeof data.notes === 'string' && data.notes) ||
                '',
              songsCount:
                typeof data.songsCount === 'number'
                  ? data.songsCount
                  : Array.isArray(data.songs)
                    ? data.songs.length
                    : 0,
              notesCount:
                typeof data.notesCount === 'number'
                  ? data.notesCount
                  : typeof data.notes === 'string' && data.notes.trim()
                    ? 1
                    : 0,
            };
          })
          .filter((plan) => plan.date)
          .sort(
            (left, right) =>
              left.date.localeCompare(right.date) || left.time.localeCompare(right.time),
          ),
      );
      setAssignments(
        assignmentsSnapshot.docs.map((snapshot) => {
          const data = snapshot.data();
          return {
            id: snapshot.id,
            servicePlanId: typeof data.servicePlanId === 'string' ? data.servicePlanId : '',
            memberId: typeof data.memberId === 'string' ? data.memberId : '',
            memberName: typeof data.memberName === 'string' ? data.memberName : 'Integrante',
            role:
              (typeof data.role === 'string' && data.role) ||
              (typeof data.function === 'string' && data.function) ||
              'Integrante',
            response:
              (typeof data.response === 'string' && data.response) ||
              (typeof data.responses?.[data.memberId] === 'string' &&
                data.responses[data.memberId]) ||
              'pending',
            responseReason:
              typeof data.responseReason === 'string' ? data.responseReason : '',
          };
        }),
      );
      setMembers(
        membersSnapshot.docs.map((snapshot) => {
          const data = snapshot.data();
          return {
            id: snapshot.id,
            name:
              (typeof data.name === 'string' && data.name) ||
              (typeof data.displayName === 'string' && data.displayName) ||
              'Integrante',
            email: typeof data.email === 'string' ? data.email : '',
          };
        }),
      );
      setUnavailabilities(
        unavailableSnapshot.docs.map((snapshot) => {
          const data = snapshot.data();
          const dateValue = parseDate(data.date);
          return {
            memberId: typeof data.memberId === 'string' ? data.memberId : '',
            date: dateValue ? dayKey(dateValue) : '',
            period: typeof data.period === 'string' ? data.period : 'Dia todo',
            reason: typeof data.reason === 'string' ? data.reason : '',
          };
        }),
      );
      setIsLoading(false);
    }

    void loadSchedules().catch((loadError: unknown) => {
      if (cancelled) return;
      setError(errorText(loadError));
      setIsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [churchId, refreshToken]);

  useEffect(() => {
    if (!initialPlanId) return;
    const plan = plans.find((item) => item.id === initialPlanId);
    if (!plan) return;
    setActiveTab((planDateTime(plan)?.getTime() ?? 0) >= Date.now() ? 'upcoming' : 'past');
    setSelectedPlanId(plan.id);
    onInitialPlanOpened?.();
  }, [initialPlanId, onInitialPlanOpened, plans]);

  const visiblePlans = useMemo(
    () => {
      const currentTime = Date.now();
      return plans.filter((plan) => {
        const start = planDateTime(plan)?.getTime() ?? 0;
        return activeTab === 'upcoming' ? start >= currentTime : start < currentTime;
      });
    },
    [activeTab, plans],
  );
  const groupedPlans = useMemo(() => {
    const groups = new Map<string, ServicePlan[]>();
    visiblePlans.forEach((plan) => {
      const group = groups.get(plan.date) ?? [];
      group.push(plan);
      groups.set(plan.date, group);
    });
    return [...groups.entries()];
  }, [visiblePlans]);

  async function handleCreatePlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError('');
    try {
      const template = templates.find((item) => item.id === selectedTemplateId);
      const planRef = doc(collection(db, 'churches', churchId, 'servicePlans'));
      const batch = writeBatch(db);
      const songsCount = template?.items.filter((item) => item.kind === 'song').length ?? 0;
      batch.set(planRef, {
        titulo: title.trim(),
        data: date,
        horario: time,
        observacoes: notes.trim(),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        songsCount,
      });
      template?.items.forEach((item, index) => {
        const setlistRef = doc(
          collection(db, 'churches', churchId, 'servicePlans', planRef.id, 'setlist'),
        );
        batch.set(setlistRef, {
          kind: item.kind,
          songId: '',
          title: item.title,
          artist: '',
          originalKey: '',
          targetKey: '',
          chordPro: '',
          bpm: null,
          youtubeUrl: '',
          spotifyUrl: '',
          duration: item.duration,
          technicalNotes: { band: '', audio: '', media: '' },
          order: index,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      });
      await batch.commit();
      setCreateOpen(false);
      setTitle('');
      setNotes('');
      setSelectedTemplateId('');
      reload();
    } catch (saveError) {
      setError(errorText(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function saveResponse(assignment: Assignment, response: 'confirmed' | 'declined') {
    let reason = '';
    if (response === 'declined') {
      if (decliningAssignmentId !== assignment.id) {
        setDecliningAssignmentId(assignment.id);
        setDeclineReason('');
        return;
      }
      reason = declineReason.trim();
    }

    setError('');
    try {
      await updateDoc(doc(db, 'churches', churchId, 'schedules', assignment.id), {
        response,
        responseReason: reason,
        [`responses.${user.uid}`]: response,
      });
      setAssignments((current) =>
        current.map((item) =>
          item.id === assignment.id
            ? { ...item, response, responseReason: reason }
            : item,
        ),
      );
      setDecliningAssignmentId(null);
      setDeclineReason('');
    } catch (saveError) {
      setError(errorText(saveError));
    }
  }

  async function handleAssign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedPlan || !selectedMemberId) return;
    const blocked = unavailabilities.find(
      (item) =>
        item.memberId === selectedMemberId &&
        item.date === selectedPlan.date &&
        isUnavailableAtTime(item, selectedPlan.time),
    );
    if (blocked) {
      setError(
        `Integrante indisponível nesta data${blocked.reason ? `: ${blocked.reason}` : '.'}`,
      );
      return;
    }

    const member = members.find((item) => item.id === selectedMemberId);
    if (!member) {
      setError('Selecione um integrante válido da equipe.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const assignmentRef = doc(collection(db, 'churches', churchId, 'schedules'));
      const unavailabilityRef = doc(
        db,
        'churches',
        churchId,
        'unavailabilities',
        `${member.id}_${selectedPlan.date}`,
      );
      await runTransaction(db, async (transaction) => {
        const latestUnavailability = await transaction.get(unavailabilityRef);
        const latestData = latestUnavailability.exists()
          ? latestUnavailability.data()
          : null;
        const latestBlock = latestData
          ? {
              memberId: member.id,
              date: selectedPlan.date,
              period:
                typeof latestData.period === 'string'
                  ? latestData.period
                  : 'Dia todo',
              reason:
                typeof latestData.reason === 'string' ? latestData.reason : '',
            }
          : null;
        if (latestBlock && isUnavailableAtTime(latestBlock, selectedPlan.time)) {
          throw new Error(
            `Integrante indisponível nesta data${latestBlock.reason ? `: ${latestBlock.reason}` : '.'}`,
          );
        }

        transaction.set(assignmentRef, {
          servicePlanId: selectedPlan.id,
          memberId: member.id,
          memberName: member.name,
          role: selectedRole,
          date: selectedPlan.date,
          time: selectedPlan.time,
          title: selectedPlan.title,
          response: 'pending',
          responseReason: '',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      });
      setAssignOpen(false);
      setSelectedMemberId('');
      reload();
    } catch (saveError) {
      setError(errorText(saveError));
    } finally {
      setIsSaving(false);
    }
  }

  async function copyPlan(plan: ServicePlan) {
    const planAssignments = assignments.filter((item) => item.servicePlanId === plan.id);
    const message = [
      `🎶 ${plan.title}`,
      `📅 ${dateLabel(parseDate(plan.date) ?? new Date())} · ${plan.time}`,
      '',
      ...planAssignments.map(
        (item) =>
          `${item.role}: ${item.memberName} (${responseLabel(item.response)})`,
      ),
      plan.notes ? `\nObservações: ${plan.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(message);
      setCopyMessage('Escala copiada para compartilhar no WhatsApp.');
      window.setTimeout(() => setCopyMessage(''), 2500);
    } catch {
      setCopyMessage('Não foi possível copiar a escala neste navegador.');
    }
  }

  function responseLabel(response: string) {
    if (response === 'confirmed') return 'Confirmado';
    if (response === 'declined') return 'Recusado';
    return 'Pendente';
  }

  function renderResponseActions(assignment: Assignment) {
    if (assignment.response === 'confirmed') {
      return <span className="response-confirmed"><Check size={14} /> Confirmado</span>;
    }
    if (assignment.response === 'declined') {
      return <span className="response-declined">Recusado</span>;
    }
    if (decliningAssignmentId === assignment.id) {
      return (
        <span className="schedule-decline-form">
          <input
            aria-label="Motivo da recusa (opcional)"
            placeholder="Motivo (opcional)"
            value={declineReason}
            onChange={(event) => setDeclineReason(event.target.value)}
          />
          <button onClick={() => void saveResponse(assignment, 'declined')}>Enviar</button>
          <button onClick={() => setDecliningAssignmentId(null)} aria-label="Cancelar recusa">
            <X size={13} />
          </button>
        </span>
      );
    }
    return (
      <span className="schedule-response-actions">
        <button
          className="schedule-confirm-button"
          onClick={() => void saveResponse(assignment, 'confirmed')}
        >
          Confirmar
        </button>
        <button
          className="schedule-decline-button"
          onClick={() => void saveResponse(assignment, 'declined')}
        >
          Recusar
        </button>
      </span>
    );
  }

  const selectedAssignments = selectedPlan
    ? assignments.filter((assignment) => assignment.servicePlanId === selectedPlan.id)
    : [];
  const blockedMember = selectedPlan
    ? unavailabilities.find(
        (item) =>
          item.memberId === selectedMemberId &&
          item.date === selectedPlan.date &&
          isUnavailableAtTime(item, selectedPlan.time),
      )
    : null;

  return (
    <div className="schedules-page">
      {error && (
        <div className="ministry-error" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button className="text-button" onClick={() => setError('')}>Fechar</button>
        </div>
      )}

      <header className="schedules-page-heading">
        <div>
          <span className="eyebrow">ORGANIZAÇÃO DA EQUIPE</span>
          <h1>Escalas</h1>
          <p>Planeje os cultos e acompanhe a participação da equipe.</p>
        </div>
        {leader && (
          <button className="primary-button" onClick={() => setCreateOpen(true)}>
            <Plus size={16} /> Escala
          </button>
        )}
      </header>

      <div className="schedule-tabs" role="tablist" aria-label="Exibição de escalas">
        <button
          className={activeTab === 'upcoming' ? 'active' : ''}
          onClick={() => setActiveTab('upcoming')}
          role="tab"
          aria-selected={activeTab === 'upcoming'}
        >
          Próximas
        </button>
        <button
          className={activeTab === 'past' ? 'active' : ''}
          onClick={() => setActiveTab('past')}
          role="tab"
          aria-selected={activeTab === 'past'}
        >
          Anteriores
        </button>
        <button className="schedule-overview-tab" onClick={onOpenOverview}>
          <CalendarDays size={14} /> Panorama
        </button>
      </div>

      {isLoading ? (
        <div className="dashboard-empty-card"><p>Carregando escalas…</p></div>
      ) : groupedPlans.length ? (
        <div className="schedule-date-groups">
          {groupedPlans.map(([dateKey, datePlans]) => {
            const dateObject = parseDate(dateKey) ?? new Date();
            return (
              <section className="schedule-date-group" key={dateKey}>
                <header className="schedule-date-heading">
                  <strong>{dateObject.getDate()} <span>•</span> {new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(dateObject)}</strong>
                  <span>{new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(dateObject)}</span>
                </header>
                <div className="service-plan-list">
                  {datePlans.map((plan) => {
                    const planAssignments = assignments.filter(
                      (assignment) => assignment.servicePlanId === plan.id,
                    );
                    const ownAssignments = planAssignments.filter(
                      (assignment) => assignment.memberId === user.uid,
                    );
                    return (
                      <article
                        className="service-plan-card"
                        key={plan.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedPlanId(plan.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedPlanId(plan.id);
                          }
                        }}
                      >
                        <div className="service-plan-main">
                          <span className="service-plan-time"><Clock3 size={14} /> {plan.time}</span>
                          <h2>{plan.title}</h2>
                          <div className="schedule-role-avatars">
                            {planAssignments.slice(0, 8).map((assignment) => (
                              <span
                                className="schedule-role-avatar"
                                key={assignment.id}
                                title={`${assignment.role}: ${assignment.memberName}`}
                              >
                                {initials(assignment.memberName)}
                              </span>
                            ))}
                            {planAssignments.length > 8 && (
                              <span className="schedule-avatar-overflow">+{planAssignments.length - 8}</span>
                            )}
                            {planAssignments.length === 0 && (
                              <span className="schedule-no-assignments">Equipe ainda não escalada</span>
                            )}
                          </div>
                          <div className="service-plan-stats">
                            <span><Users size={13} /> {new Set(planAssignments.map((item) => item.memberId)).size} integrantes</span>
                            <span><Music2 size={13} /> {plan.songsCount} músicas</span>
                            <span><MessageSquare size={13} /> {plan.notesCount} notas</span>
                          </div>
                        </div>
                        <div className="service-plan-right">
                          <div className="service-plan-roles">
                            {planAssignments.slice(0, 4).map((assignment) => (
                              <span key={assignment.id}>
                                {assignment.role === 'Mesa de som' ? (
                                  <AudioLines size={11} />
                                ) : assignment.role === 'Mídia' ? (
                                  <CalendarDays size={11} />
                                ) : (
                                  <Music2 size={11} />
                                )}
                                {assignment.role}
                              </span>
                            ))}
                            {planAssignments.length > 4 && <span>+{planAssignments.length - 4}</span>}
                          </div>
                          {ownAssignments.map((assignment) => (
                            <div
                              className="my-schedule-response"
                              key={assignment.id}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <strong>Você: {assignment.role}</strong>
                              {renderResponseActions(assignment)}
                            </div>
                          ))}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="schedules-empty-state">
          <span><CalendarDays size={23} /></span>
          <h2>{activeTab === 'upcoming' ? 'Nenhuma escala próxima' : 'Nenhuma escala anterior'}</h2>
          <p>
            {activeTab === 'upcoming'
              ? 'Quando os próximos cultos forem criados, eles aparecerão aqui.'
              : 'Os cultos realizados aparecerão nesta lista.'}
          </p>
          {activeTab === 'upcoming' && leader && (
            <button className="primary-button" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> Criar primeira escala
            </button>
          )}
        </div>
      )}

      {copyMessage && <div className="schedule-copy-toast" role="status">{copyMessage}</div>}

      {(createOpen || selectedPlan || assignOpen) && (
        <div
          className="modal-backdrop ministry-modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setCreateOpen(false);
              setSelectedPlanId(null);
              setAssignOpen(false);
              setError('');
            }
          }}
        >
          {createOpen && (
            <section className="dialog-card ministry-modal schedule-form-modal" role="dialog" aria-modal="true" aria-labelledby="create-plan-title">
              <button className="icon-button dialog-close" onClick={() => setCreateOpen(false)} aria-label="Fechar"><X size={18} /></button>
              <span className="eyebrow">NOVA ESCALA</span>
              <h2 id="create-plan-title">Criar culto ou evento</h2>
              <form className="auth-form ministry-form" onSubmit={(event) => void handleCreatePlan(event)}>
                <label>Título<input required maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Culto de Celebração" /></label>
                <div className="schedule-form-row">
                  <label>Data<input type="date" required min={today} value={date} onChange={(event) => setDate(event.target.value)} /></label>
                  <label>Horário<input type="time" required value={time} onChange={(event) => setTime(event.target.value)} /></label>
                </div>
                {templates.length > 0 && (
                  <label>Modelo de roteiro
                    <select value={selectedTemplateId} onChange={(event) => setSelectedTemplateId(event.target.value)}>
                      <option value="">Sem modelo</option>
                      {templates.map((template) => <option value={template.id} key={template.id}>{template.title}</option>)}
                    </select>
                  </label>
                )}
                <label>Observações<textarea rows={4} maxLength={1500} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
                {error && <p className="form-message" role="alert">{error}</p>}
                <button className="primary-button auth-submit" disabled={isSaving}>{isSaving ? 'Salvando…' : 'Criar escala'}</button>
              </form>
            </section>
          )}

          {selectedPlan && !createOpen && !assignOpen && (
            <section className="dialog-card ministry-modal schedule-detail-modal" role="dialog" aria-modal="true" aria-labelledby="schedule-detail-title">
              <button className="icon-button dialog-close" onClick={() => setSelectedPlanId(null)} aria-label="Fechar"><X size={18} /></button>
              <span className="eyebrow">DETALHES DA ESCALA</span>
              <h2 id="schedule-detail-title">{selectedPlan.title}</h2>
              <p className="schedule-detail-datetime"><CalendarDays size={15} /> {dateLabel(parseDate(selectedPlan.date) ?? new Date())} · {selectedPlan.time}</p>
              {selectedPlan.notes && <p className="schedule-detail-notes">{selectedPlan.notes}</p>}
              <div className="schedule-detail-header">
                <h3>Equipe escalada</h3>
                {leader && (
                  <button className="outline-button" onClick={() => { setAssignOpen(true); setSelectedMemberId(''); }}>
                    <Plus size={14} /> Escalar Integrante
                  </button>
                )}
              </div>
              <div className="schedule-assignment-list">
                {roleOptions.map((instrumentRole) => {
                  const roleAssignments = selectedAssignments.filter(
                    (assignment) => assignment.role === instrumentRole,
                  );
                  return (
                    <div className="schedule-assignment-role" key={instrumentRole}>
                      <strong>{instrumentRole}</strong>
                      {roleAssignments.length ? (
                        roleAssignments.map((assignment) => (
                          <div className="schedule-assignment-person" key={assignment.id}>
                            <span className="birthday-avatar">{initials(assignment.memberName)}</span>
                            <span className="schedule-assignment-name">
                              <strong>{assignment.memberName}</strong>
                              <span className={`schedule-status ${assignment.response}`}>
                                {responseLabel(assignment.response)}
                              </span>
                            </span>
                            {assignment.memberId === user.uid && renderResponseActions(assignment)}
                            {assignment.response === 'declined' && assignment.responseReason && (
                              <small className="decline-reason">{assignment.responseReason}</small>
                            )}
                          </div>
                        ))
                      ) : (
                        <span className="unfilled-role">Vaga disponível</span>
                      )}
                    </div>
                  );
                })}
              </div>
              <ServicePlanDetailPage
                churchId={churchId}
                planId={selectedPlan.id}
                planTitle={selectedPlan.title}
                planTime={selectedPlan.time}
                canManage={leader}
                user={user}
                onSongsChanged={reload}
              />
              <div className="schedule-detail-footer">
                <button className="outline-button" onClick={() => void copyPlan(selectedPlan)}>
                  <Copy size={14} /> Copiar Escala para WhatsApp
                </button>
              </div>
            </section>
          )}

          {assignOpen && selectedPlan && (
            <section className="dialog-card ministry-modal schedule-assign-modal" role="dialog" aria-modal="true" aria-labelledby="assign-member-title">
              <button className="icon-button dialog-close" onClick={() => setAssignOpen(false)} aria-label="Fechar"><X size={18} /></button>
              <span className="eyebrow">MONTAR EQUIPE</span>
              <h2 id="assign-member-title">Escalar integrante</h2>
              <form className="auth-form ministry-form" onSubmit={(event) => void handleAssign(event)}>
                <label>Função
                  <select value={selectedRole} onChange={(event) => setSelectedRole(event.target.value)}>
                    {roleOptions.map((instrumentRole) => <option key={instrumentRole}>{instrumentRole}</option>)}
                  </select>
                </label>
                <label>Integrante
                  <select required value={selectedMemberId} onChange={(event) => { setSelectedMemberId(event.target.value); setError(''); }}>
                    <option value="">Selecione uma pessoa</option>
                    {members.map((member) => <option value={member.id} key={member.id}>{member.name}</option>)}
                  </select>
                </label>
                {blockedMember && (
                  <div className="schedule-unavailable-warning" role="alert">
                    <AlertTriangle size={18} />
                    <span>
                      <strong>Integrante indisponível nesta data</strong>
                      <small>{blockedMember.period}{blockedMember.reason ? ` · ${blockedMember.reason}` : ''}</small>
                    </span>
                  </div>
                )}
                {error && <p className="form-message" role="alert">{error}</p>}
                <button className="primary-button auth-submit" disabled={isSaving || !selectedMemberId || Boolean(blockedMember)}>
                  {isSaving ? 'Salvando…' : 'Adicionar à escala'}
                </button>
              </form>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
