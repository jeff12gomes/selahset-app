import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, getDocs } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { db } from '../../lib/firebase';

type ServicePlan = { id: string; title: string; date: string; time: string };
type ScheduleAssignment = { servicePlanId: string; memberId: string; role: string };
type TeamMember = { id: string; name: string };
type Unavailability = { memberId: string; date: string; period: string };

interface ScheduleOverviewPageProps {
  churchId: string;
  onBack: () => void;
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDate(value: unknown) {
  if (typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (match) return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value instanceof Date) return value;
  if (typeof value === 'object' && value !== null) {
    if ('toDate' in value && typeof value.toDate === 'function') return value.toDate();
    if ('seconds' in value && typeof value.seconds === 'number') {
      return new Date(value.seconds * 1000);
    }
  }
  return null;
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

export function ScheduleOverviewPage({ churchId, onBack }: ScheduleOverviewPageProps) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [plans, setPlans] = useState<ServicePlan[]>([]);
  const [assignments, setAssignments] = useState<ScheduleAssignment[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [unavailabilities, setUnavailabilities] = useState<Unavailability[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [refreshToken, setRefreshToken] = useState(0);
  const reload = useCallback(() => setRefreshToken((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError('');
    Promise.all([
      getDocs(collection(db, 'churches', churchId, 'servicePlans')),
      getDocs(collection(db, 'churches', churchId, 'schedules')),
      getDocs(collection(db, 'churches', churchId, 'members')),
      getDocs(collection(db, 'churches', churchId, 'unavailabilities')),
    ])
      .then(([plansSnapshot, assignmentsSnapshot, membersSnapshot, unavailableSnapshot]) => {
        if (cancelled) return;
        setPlans(
          plansSnapshot.docs.flatMap((snapshot) => {
            const data = snapshot.data();
            const date = parseDate(data.data ?? data.date);
            if (!date) return [];
            return [{
              id: snapshot.id,
              title:
                (typeof data.titulo === 'string' && data.titulo) ||
                (typeof data.title === 'string' && data.title) ||
                'Culto / evento',
              date: dayKey(date),
              time:
                (typeof data.horario === 'string' && data.horario) ||
                (typeof data.time === 'string' && data.time) ||
                '—',
            }];
          }),
        );
        setAssignments(
          assignmentsSnapshot.docs.map((snapshot) => {
            const data = snapshot.data();
            return {
              servicePlanId: typeof data.servicePlanId === 'string' ? data.servicePlanId : '',
              memberId: typeof data.memberId === 'string' ? data.memberId : '',
              role:
                (typeof data.role === 'string' && data.role) ||
                (typeof data.function === 'string' && data.function) ||
                'Integrante',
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
            };
          }),
        );
        setUnavailabilities(
          unavailableSnapshot.docs.map((snapshot) => {
            const data = snapshot.data();
            const date = parseDate(data.date);
            return {
              memberId: typeof data.memberId === 'string' ? data.memberId : '',
              date: date ? dayKey(date) : '',
              period: typeof data.period === 'string' ? data.period : 'Dia todo',
            };
          }),
        );
        setIsLoading(false);
      })
      .catch((loadError: unknown) => {
        if (cancelled) return;
        setError(
          loadError instanceof Error
            ? `Não foi possível carregar o panorama: ${loadError.message}`
            : 'Não foi possível carregar o panorama.',
        );
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [churchId, refreshToken]);

  const monthPlans = useMemo(
    () =>
      plans
        .filter((plan) => {
          const date = parseDate(plan.date);
          return date?.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
        })
        .sort((left, right) => left.date.localeCompare(right.date)),
    [month, plans],
  );
  const monthLabel = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(month);

  return (
    <div className="schedule-overview-page">
      {error && (
        <div className="ministry-error" role="alert">
          <AlertTriangle size={17} />
          <span>{error}</span>
          <button className="text-button" onClick={reload}>Tentar novamente</button>
        </div>
      )}
      <header className="schedules-page-heading">
        <div>
          <span className="eyebrow">PANORAMA DA EQUIPE</span>
          <h1>Panorama de escalas</h1>
          <p>Veja a distribuição das funções e os bloqueios da equipe no mês.</p>
        </div>
        <button className="outline-button" onClick={onBack}><ArrowLeft size={15} /> Voltar às Escalas</button>
      </header>

      <section className="schedule-overview-card">
        <header className="schedule-overview-heading">
          <div>
            <h2>{monthLabel}</h2>
            <span>{monthPlans.length} {monthPlans.length === 1 ? 'culto ou evento' : 'cultos e eventos'}</span>
          </div>
          <div className="calendar-month-controls">
            <button
              className="icon-button"
              onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}
              aria-label="Mês anterior"
            >
              <ChevronLeft size={17} />
            </button>
            <button
              className="icon-button"
              onClick={() => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}
              aria-label="Próximo mês"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </header>

        {isLoading ? (
          <div className="dashboard-empty-card"><p>Carregando panorama…</p></div>
        ) : monthPlans.length && members.length ? (
          <div className="schedule-overview-scroll">
            <table className="schedule-overview-table">
              <thead>
                <tr>
                  <th className="overview-member-column">Equipe</th>
                  {monthPlans.map((plan) => {
                    const date = parseDate(plan.date) ?? new Date();
                    return (
                      <th key={plan.id}>
                        <span className="overview-date">{String(date.getDate()).padStart(2, '0')} · {new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }).format(date)}</span>
                        <strong>{plan.title}</strong>
                        <small>{plan.time}</small>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {members.map((member) => (
                  <tr key={member.id}>
                    <th className="overview-member-column">
                      <span className="birthday-avatar">{initials(member.name)}</span>
                      <strong>{member.name}</strong>
                    </th>
                    {monthPlans.map((plan) => {
                      const blocked = unavailabilities.find(
                        (entry) => entry.memberId === member.id && entry.date === plan.date,
                      );
                      const roles = assignments
                        .filter(
                          (assignment) =>
                            assignment.servicePlanId === plan.id &&
                            assignment.memberId === member.id,
                        )
                        .map((assignment) => assignment.role);
                      return (
                        <td key={plan.id}>
                          {roles.length ? (
                            <span className="overview-role-cell" title={roles.join(', ')}>
                              {roles.join(' · ')}
                            </span>
                          ) : blocked ? (
                            <span
                              className="overview-blocked-cell"
                              title={`${blocked.period} indisponível`}
                            >
                              Bloqueado
                            </span>
                          ) : (
                            <span className="overview-empty-cell">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="schedules-empty-state overview-empty-state">
            <span><CalendarDays size={23} /></span>
            <h2>{monthPlans.length ? 'Nenhum membro cadastrado' : 'Nenhuma escala neste mês'}</h2>
            <p>
              {monthPlans.length
                ? 'Os integrantes aparecerão aqui assim que forem adicionados ao ministério.'
                : 'Crie um culto ou evento para começar a montar o panorama mensal.'}
            </p>
          </div>
        )}
      </section>
      <p className="overview-legend">
        <span><i className="legend-role" /> Função escalada</span>
        <span><i className="legend-blocked" /> Indisponibilidade</span>
      </p>
    </div>
  );
}
