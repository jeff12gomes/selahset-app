import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  arrayRemove,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import {
  CalendarDays,
  Clipboard,
  Copy,
  Crown,
  Guitar,
  KeyRound,
  Music2,
  Pencil,
  Plus,
  Save,
  Settings2,
  Shield,
  Trash2,
  UserRound,
  Users,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { MinistryMembership, UserProfile } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { createInviteLink } from '../../lib/inviteLink';

const DEFAULT_ROLES = [
  'Vocalista',
  'Ministro',
  'Violão',
  'Guitarra',
  'Baixo',
  'Bateria',
  'Teclado',
  'Mesa de som',
  'Mídia/Projeção',
];

type SettingsTab = 'info' | 'members';
type SettingsModal = 'invite' | 'roles' | 'leaders' | 'templates' | 'profile' | null;
type MemberProfile = {
  id: string;
  name: string;
  email: string;
  funcoes: string[];
  perfil: 'lider' | 'membro';
  role: MinistryMembership['role'];
  active: boolean;
  birthDate: string;
};
type TemplateItem = { kind: 'song' | 'moment'; title: string; duration: number };
type MinistryTemplate = { id: string; title: string; items: TemplateItem[] };
type MinistrySettingsPageProps = {
  churchId: string;
  churchName: string;
  inviteCode: string | null;
  role: MinistryMembership['role'];
  user: User;
  profile: UserProfile;
  onMinistryUpdated: (
    updates: Partial<Pick<MinistryMembership, 'name' | 'role' | 'inviteCode'>>,
  ) => void;
};

function isLeader(role: MinistryMembership['role'] | string | null | undefined) {
  return role === 'owner' || role === 'lider' || role === 'admin';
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

function firestoreError(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
  if (code.includes('permission-denied')) {
    return 'O acesso foi negado. Confira as regras do Firestore para este ministério.';
  }
  if (code.includes('unavailable') || code.includes('network')) {
    return 'Não foi possível conectar ao Firestore. Verifique a rede e tente novamente.';
  }
  return error instanceof Error ? error.message : 'Não foi possível salvar as alterações.';
}

function makeInviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (byte) => alphabet[byte % alphabet.length]).join('');
}

function memberRole(value: unknown): 'lider' | 'membro' {
  return value === 'lider' || value === 'owner' || value === 'admin' ? 'lider' : 'membro';
}

function templateItems(value: unknown): TemplateItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item !== 'object' || item === null) return [];
    const data = item as Record<string, unknown>;
    if (typeof data.title !== 'string' || !data.title.trim()) return [];
    return [{
      kind: data.kind === 'song' ? 'song' as const : 'moment' as const,
      title: data.title,
      duration: typeof data.duration === 'number' && data.duration > 0 ? data.duration : 5,
    }];
  });
}

function parseTemplateText(value: string) {
  const lines = value.split('\n').map((line) => line.trim()).filter(Boolean);
  if (!lines.length) throw new Error('Inclua ao menos um item no roteiro.');
  if (lines.length > 50) throw new Error('Um modelo pode ter no máximo 50 itens.');
  return lines.map((line) => {
    const [kindValue, titleValue, durationValue] = line.split('|').map((part) => part.trim());
    const normalizedKind = kindValue?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    const duration = Number(durationValue);
    if (
      (normalizedKind !== 'momento' && normalizedKind !== 'musica') ||
      !titleValue ||
      !Number.isInteger(duration) ||
      duration < 1 ||
      duration > 240
    ) {
      throw new Error('Use uma linha por item no formato: momento|Oração Inicial|5 ou música|Louvor 1|5.');
    }
    return {
      kind: normalizedKind === 'musica' ? 'song' as const : 'moment' as const,
      title: titleValue,
      duration,
    };
  });
}

export function MinistrySettingsPage({
  churchId,
  churchName,
  inviteCode,
  role,
  user,
  profile,
  onMinistryUpdated,
}: MinistrySettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('info');
  const [activeModal, setActiveModal] = useState<SettingsModal>(null);
  const [members, setMembers] = useState<MemberProfile[]>([]);
  const [customRoles, setCustomRoles] = useState<Array<{ id: string; name: string }>>([]);
  const [templates, setTemplates] = useState<MinistryTemplate[]>([]);
  const [ownerId, setOwnerId] = useState('');
  const nameEditingRef = useRef(false);
  const [ministryName, setMinistryName] = useState(churchName);
  const [invite, setInvite] = useState(inviteCode ?? '');
  const [nameEditing, setNameEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(churchName);
  const [newRole, setNewRole] = useState('');
  const [roleDrafts, setRoleDrafts] = useState<Record<string, boolean>>({});
  const [editingMember, setEditingMember] = useState<MemberProfile | null>(null);
  const [memberFunctions, setMemberFunctions] = useState<string[]>([]);
  const [profileName, setProfileName] = useState(user.displayName ?? '');
  const [profileFunctions, setProfileFunctions] = useState<string[]>([]);
  const [birthDate, setBirthDate] = useState('');
  const [templateTitle, setTemplateTitle] = useState('');
  const [templateText, setTemplateText] = useState('');
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const leader = isLeader(role);
  const functionOptions = useMemo(
    () => [...DEFAULT_ROLES, ...customRoles.map((item) => item.name)],
    [customRoles],
  );

  useEffect(() => {
    setMinistryName(churchName);
    setNameDraft(churchName);
  }, [churchName]);

  useEffect(() => {
    setInvite(inviteCode ?? '');
  }, [inviteCode]);

  useEffect(() => {
    nameEditingRef.current = false;
    setNameEditing(false);
    setActiveModal(null);
    setEditingMember(null);
    setRoleDrafts({});
    setError('');
    setNotice('');
  }, [churchId]);

  useEffect(() => {
    setIsLoading(true);
    const churchUnsubscribe = onSnapshot(
      doc(db, 'churches', churchId),
      (snapshot) => {
        if (!snapshot.exists()) {
          setError('Este ministério não foi encontrado no Firestore.');
          setIsLoading(false);
          return;
        }
        const data = snapshot.data();
        const nextOwnerId = typeof data.ownerId === 'string' ? data.ownerId : '';
        setOwnerId(nextOwnerId);
        if (typeof data.name === 'string') {
          setMinistryName(data.name);
          if (!nameEditingRef.current) setNameDraft(data.name);
        }
        if (typeof data.inviteCode === 'string') setInvite(data.inviteCode);
        setIsLoading(false);
      },
      (snapshotError) => {
        setError(firestoreError(snapshotError));
        setIsLoading(false);
      },
    );
    const membersUnsubscribe = onSnapshot(
      collection(db, 'churches', churchId, 'members'),
      (snapshot) => {
        const nextMembers = snapshot.docs.map((memberSnapshot) => {
          const data = memberSnapshot.data();
          const storedRole =
            data.role === 'owner' ||
            data.role === 'member' ||
            data.role === 'lider' ||
            data.role === 'admin'
              ? data.role
              : null;
          return {
            id: memberSnapshot.id,
            name:
              (typeof data.name === 'string' && data.name) ||
              (typeof data.nome === 'string' && data.nome) ||
              (typeof data.displayName === 'string' && data.displayName) ||
              'Integrante',
            email: typeof data.email === 'string' ? data.email : '',
            funcoes: Array.isArray(data.funcoes)
              ? data.funcoes.filter((item): item is string => typeof item === 'string')
              : Array.isArray(data.functions)
                ? data.functions.filter((item): item is string => typeof item === 'string')
                : [],
            perfil: memberRole(storedRole ?? data.perfil),
            role: storedRole,
            active: data.ativo !== false,
            birthDate: typeof data.birthDate === 'string' ? data.birthDate : '',
          };
        }).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'));
        setMembers(nextMembers);
        const member = nextMembers.find((item) => item.id === user.uid);
        if (member) {
          setProfileName((current) => current || member.name);
          setProfileFunctions(member.funcoes);
          setBirthDate(member.birthDate);
        }
      },
      (snapshotError) => setError(firestoreError(snapshotError)),
    );
    const rolesUnsubscribe = onSnapshot(
      collection(db, 'churches', churchId, 'roles'),
      (snapshot) => {
        setCustomRoles(snapshot.docs.flatMap((roleSnapshot) => {
          const data = roleSnapshot.data();
          if (typeof data.name !== 'string' || !data.name.trim()) return [];
          if (DEFAULT_ROLES.includes(data.name)) return [];
          return [{ id: roleSnapshot.id, name: data.name.trim() }];
        }).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')));
      },
      (snapshotError) => setError(firestoreError(snapshotError)),
    );
    const templatesUnsubscribe = onSnapshot(
      collection(db, 'churches', churchId, 'templates'),
      (snapshot) => {
        setTemplates(snapshot.docs.map((templateSnapshot) => {
          const data = templateSnapshot.data();
          return {
            id: templateSnapshot.id,
            title: typeof data.title === 'string' ? data.title : 'Modelo sem título',
            items: templateItems(data.items),
          };
        }).sort((left, right) => left.title.localeCompare(right.title, 'pt-BR')));
      },
      (snapshotError) => setError(firestoreError(snapshotError)),
    );
    return () => {
      churchUnsubscribe();
      membersUnsubscribe();
      rolesUnsubscribe();
      templatesUnsubscribe();
    };
  }, [churchId, user.uid]);

  function showError(operationError: unknown) {
    setNotice('');
    setError(firestoreError(operationError));
  }

  function toggleFunction(
    functionName: string,
    selected: string[],
    setSelected: (next: string[]) => void,
  ) {
    setSelected(
      selected.includes(functionName)
        ? selected.filter((item) => item !== functionName)
        : [...selected, functionName],
    );
  }

  async function saveMinistryName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = nameDraft.trim();
    if (!nextName) {
      setError('Informe o nome do ministério.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'churches', churchId), {
        name: nextName,
        updatedAt: serverTimestamp(),
      });
      if (profile.churchId === churchId) {
        batch.set(doc(db, 'users', user.uid), {
          churchName: nextName,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      }
      await batch.commit();
      setMinistryName(nextName);
      setNameEditing(false);
      nameEditingRef.current = false;
      onMinistryUpdated({ name: nextName });
      setNotice('Nome do ministério atualizado.');
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function copyInvitation() {
    if (!invite) {
      setError('Este ministério ainda não possui código de convite.');
      return;
    }
    const baseUrl = new URL(import.meta.env.BASE_URL, window.location.origin).toString();
    const message = `Olá! Faça parte do ministério ${ministryName} no SelahSet. Acesse ${baseUrl} e entre com o código de convite ${invite}.`;
    try {
      await navigator.clipboard.writeText(message);
      setError('');
      setNotice('Convite copiado. Agora é só enviar para a equipe.');
    } catch (copyError) {
      showError(copyError);
    }
  }

  async function copyInviteLink() {
    if (!invite) {
      setError('Este ministério ainda não possui código de convite.');
      return;
    }
    try {
      await setDoc(
        doc(db, 'churchInvites', invite),
        { churchId, churchName: ministryName },
        { merge: true },
      );
      await navigator.clipboard.writeText(createInviteLink(invite));
      setError('');
      setNotice('Link de convite copiado!');
    } catch (copyError) {
      showError(copyError);
    }
  }

  async function rotateInviteCode() {
    if (!leader) return;
    const nextCode = makeInviteCode();
    setIsSaving(true);
    setError('');
    try {
      const churchRef = doc(db, 'churches', churchId);
      const nextInviteRef = doc(db, 'churchInvites', nextCode);
      await runTransaction(db, async (transaction) => {
        const [churchSnapshot, nextInviteSnapshot] = await Promise.all([
          transaction.get(churchRef),
          transaction.get(nextInviteRef),
        ]);
        if (!churchSnapshot.exists()) throw new Error('Este ministério não foi encontrado.');
        if (nextInviteSnapshot.exists()) throw new Error('Não foi possível gerar um código único. Tente novamente.');
        const currentCode = churchSnapshot.data().inviteCode;
        const currentInviteRef =
          typeof currentCode === 'string' && currentCode !== nextCode
            ? doc(db, 'churchInvites', currentCode)
            : null;
        const currentInviteSnapshot = currentInviteRef
          ? await transaction.get(currentInviteRef)
          : null;
        if (
          currentInviteRef &&
          currentInviteSnapshot?.exists() &&
          currentInviteSnapshot.data().churchId === churchId
        ) {
          transaction.delete(currentInviteRef);
        }
        transaction.set(nextInviteRef, {
          churchId,
          churchName:
            typeof churchSnapshot.data().name === 'string'
              ? churchSnapshot.data().name
              : 'Ministério',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
        transaction.update(churchRef, {
          inviteCode: nextCode,
          updatedAt: serverTimestamp(),
        });
        if (profile.churchId === churchId) {
          transaction.set(doc(db, 'users', user.uid), {
            inviteCode: nextCode,
            updatedAt: serverTimestamp(),
          }, { merge: true });
        }
      });
      setInvite(nextCode);
      onMinistryUpdated({ inviteCode: nextCode });
      setNotice('Novo código de convite gerado. O código anterior foi desativado.');
    } catch (rotateError) {
      showError(rotateError);
    } finally {
      setIsSaving(false);
    }
  }

  async function addCustomRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newRole.trim();
    if (!name) return;
    if ([...DEFAULT_ROLES, ...customRoles.map((item) => item.name)].some((item) => item.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
      setError('Esta função já existe no ministério.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      await setDoc(doc(collection(db, 'churches', churchId, 'roles')), {
        name,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setNewRole('');
      setNotice('Função adicionada.');
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function removeCustomRole(roleId: string) {
    setIsSaving(true);
    setError('');
    try {
      await deleteDoc(doc(db, 'churches', churchId, 'roles', roleId));
      setNotice('Função personalizada removida.');
    } catch (deleteError) {
      showError(deleteError);
    } finally {
      setIsSaving(false);
    }
  }

  function openLeadersModal() {
    setRoleDrafts(Object.fromEntries(members.map((member) => [member.id, member.perfil === 'lider'])));
    setActiveModal('leaders');
  }

  async function saveLeadership() {
    const leaderCount = members.filter((member) =>
      member.active && (roleDrafts[member.id] ?? member.perfil === 'lider'),
    ).length;
    if (!leaderCount) {
      setError('O ministério precisa manter ao menos um administrador.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const batch = writeBatch(db);
      let updatedRole: MinistryMembership['role'] | undefined;
      let hasUpdates = false;
      members.forEach((member) => {
        const promote = roleDrafts[member.id] ?? member.perfil === 'lider';
        if (member.id === ownerId || member.role === 'owner' || promote === (member.perfil === 'lider')) return;
        const nextRole = promote ? 'lider' : 'member';
        hasUpdates = true;
        batch.update(doc(db, 'churches', churchId, 'members', member.id), {
          perfil: promote ? 'lider' : 'membro',
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
        if (member.id === user.uid) updatedRole = nextRole;
      });
      if (hasUpdates) await batch.commit();
      if (updatedRole) onMinistryUpdated({ role: updatedRole });
      setActiveModal(null);
      setNotice('Permissões dos administradores atualizadas.');
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  function openMemberEditor(member: MemberProfile) {
    setEditingMember(member);
    setMemberFunctions(member.funcoes);
  }

  async function saveMemberFunctions() {
    if (!editingMember) return;
    setIsSaving(true);
    setError('');
    try {
      await updateDoc(doc(db, 'churches', churchId, 'members', editingMember.id), {
        funcoes: memberFunctions,
        updatedAt: serverTimestamp(),
      });
      setEditingMember(null);
      setNotice(`Funções de ${editingMember.name} atualizadas.`);
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function removeInactiveMember(member: MemberProfile) {
    if (!leader || member.active || member.id === user.uid) return;
    if (!window.confirm(`Remover ${member.name} deste ministério?`)) return;
    setIsSaving(true);
    setError('');
    try {
      const memberRef = doc(db, 'churches', churchId, 'members', member.id);
      const churchRef = doc(db, 'churches', churchId);
      const userRef = doc(db, 'users', member.id);
      await runTransaction(db, async (transaction) => {
        const [memberSnapshot, churchSnapshot, userSnapshot] = await Promise.all([
          transaction.get(memberRef),
          transaction.get(churchRef),
          transaction.get(userRef),
        ]);
        if (!memberSnapshot.exists()) return;
        if (memberSnapshot.data().ativo !== false) {
          throw new Error('Só é possível remover integrantes inativos.');
        }
        transaction.delete(memberRef);
        if (churchSnapshot.exists()) {
          transaction.update(churchRef, { memberIds: arrayRemove(member.id) });
        }
        if (userSnapshot.exists()) {
          const userData = userSnapshot.data();
          const currentChurchIds = Array.isArray(userData.churchIds)
            ? userData.churchIds.filter((id): id is string => typeof id === 'string')
            : typeof userData.churchId === 'string'
              ? [userData.churchId]
              : [];
          const churchIds = currentChurchIds.filter((id) => id !== churchId);
          const profileUpdate: Record<string, unknown> = {
            churchIds,
            updatedAt: serverTimestamp(),
          };
          if (userData.churchId === churchId) {
            profileUpdate.churchId = churchIds[0] ?? null;
            profileUpdate.churchName = null;
            profileUpdate.churchRole = null;
            profileUpdate.inviteCode = null;
          }
          transaction.set(userRef, profileUpdate, { merge: true });
        }
      });
      setNotice(`${member.name} foi removido do ministério.`);
    } catch (removeError) {
      showError(removeError);
    } finally {
      setIsSaving(false);
    }
  }

  async function saveOwnProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = profileName.trim();
    if (!name) {
      setError('Informe seu nome de exibição.');
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      await updateProfile(user, { displayName: name });
      await setDoc(doc(db, 'churches', churchId, 'members', user.uid), {
        uid: user.uid,
        name,
        nome: name,
        email: user.email ?? '',
        funcoes: profileFunctions,
        birthDate: birthDate || null,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setActiveModal(null);
      setNotice('Seu perfil no ministério foi atualizado.');
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function saveTemplate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = templateTitle.trim();
    if (!title) {
      setError('Informe um nome para o modelo.');
      return;
    }
    let items: TemplateItem[];
    try {
      items = parseTemplateText(templateText);
    } catch (parseError) {
      setError(firestoreError(parseError));
      return;
    }
    setIsSaving(true);
    setError('');
    try {
      const templateRef = editingTemplateId
        ? doc(db, 'churches', churchId, 'templates', editingTemplateId)
        : doc(collection(db, 'churches', churchId, 'templates'));
      await setDoc(templateRef, {
        title,
        items,
        ...(!editingTemplateId
          ? { createdBy: user.uid, createdAt: serverTimestamp() }
          : {}),
        updatedAt: serverTimestamp(),
      }, { merge: Boolean(editingTemplateId) });
      setTemplateTitle('');
      setTemplateText('');
      setEditingTemplateId(null);
      setNotice(editingTemplateId ? 'Modelo de roteiro atualizado.' : 'Modelo de roteiro salvo e disponível ao criar uma escala.');
    } catch (saveError) {
      showError(saveError);
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteTemplate(templateId: string) {
    setIsSaving(true);
    setError('');
    try {
      await deleteDoc(doc(db, 'churches', churchId, 'templates', templateId));
      if (editingTemplateId === templateId) {
        setEditingTemplateId(null);
        setTemplateTitle('');
        setTemplateText('');
      }
      setNotice('Modelo de roteiro removido.');
    } catch (deleteError) {
      showError(deleteError);
    } finally {
      setIsSaving(false);
    }
  }

  function editTemplate(template: MinistryTemplate) {
    setTemplateTitle(template.title);
    setTemplateText(template.items
      .map((item) => `${item.kind === 'song' ? 'música' : 'momento'}|${item.title}|${item.duration}`)
      .join('\n'));
    setEditingTemplateId(template.id);
  }

  return (
    <section className="ministry-settings-page">
      <header className="ministry-page-heading settings-page-heading">
        <div>
          <span className="eyebrow">ADMINISTRAÇÃO DO MINISTÉRIO</span>
          <h1>Ministério</h1>
          <p>Gerencie as informações, funções e integrantes da equipe.</p>
        </div>
      </header>

      {(error || notice) && (
        <div className={error ? 'ministry-error' : 'ministry-settings-notice'} role={error ? 'alert' : 'status'}>
          <span>{error || notice}</span>
          <button className="text-button" onClick={() => { setError(''); setNotice(''); }}>Fechar</button>
        </div>
      )}

      <div className="settings-tabs" role="tablist" aria-label="Configurações do ministério">
        <button
          id="settings-tab-info"
          role="tab"
          aria-selected={activeTab === 'info'}
          aria-controls="settings-panel-info"
          className={activeTab === 'info' ? 'active' : ''}
          onClick={() => setActiveTab('info')}
        >
          Informações
        </button>
        <button
          id="settings-tab-members"
          role="tab"
          aria-selected={activeTab === 'members'}
          aria-controls="settings-panel-members"
          className={activeTab === 'members' ? 'active' : ''}
          onClick={() => setActiveTab('members')}
        >
          Membros <span>{members.length}</span>
        </button>
      </div>

      {isLoading ? (
        <div className="ministry-loading">Carregando configurações…</div>
      ) : activeTab === 'info' ? (
        <div id="settings-panel-info" role="tabpanel" aria-labelledby="settings-tab-info" className="settings-info-panel">
          <section className="settings-ministry-card">
            <div className="settings-ministry-icon"><Users size={20} /></div>
            <div className="settings-ministry-main">
              <span className="eyebrow">MINISTÉRIO ATIVO</span>
              {nameEditing ? (
                <form className="settings-name-form" onSubmit={(event) => void saveMinistryName(event)}>
                  <input
                    autoFocus
                    maxLength={100}
                    value={nameDraft}
                    onChange={(event) => setNameDraft(event.target.value)}
                    aria-label="Nome do ministério"
                  />
                  <button className="primary-button" disabled={isSaving}><Save size={14} /> Salvar</button>
                  <button type="button" className="icon-button" onClick={() => { nameEditingRef.current = false; setNameEditing(false); setNameDraft(ministryName); }} aria-label="Cancelar edição"><X size={15} /></button>
                </form>
              ) : (
                <div className="settings-ministry-title-row">
                  <h2>{ministryName}</h2>
                  {leader && <button className="text-button" onClick={() => { nameEditingRef.current = true; setNameEditing(true); }}>Editar nome</button>}
                </div>
              )}
              <div className="settings-invite-inline">
                <KeyRound size={15} />
                <span>Código de convite <strong>{invite || 'Não configurado'}</strong></span>
                <button className="outline-button" disabled={!invite} onClick={() => void copyInvitation()}>
                  <Copy size={14} /> Copiar convite
                </button>
                <button className="invite-link-button" disabled={!invite} onClick={() => void copyInviteLink()}>
                  LINK CONVITE
                </button>
              </div>
            </div>
          </section>

          <div className="settings-section-title">
            <div><h2>Configurações</h2><p>Acesso rápido às ferramentas de administração.</p></div>
          </div>
          <div className="settings-action-grid">
            <button className="settings-action-card" onClick={() => setActiveModal('invite')}>
              <span className="settings-action-icon"><KeyRound size={19} /></span>
              <span><strong>Convidar membros</strong><small>Copie o código ou gere um novo convite</small></span>
              <Plus size={16} />
            </button>
            <button className="settings-action-card" onClick={() => setActiveModal('roles')}>
              <span className="settings-action-icon"><Guitar size={19} /></span>
              <span><strong>Funções e instrumentos</strong><small>{DEFAULT_ROLES.length + customRoles.length} funções disponíveis</small></span>
              <Plus size={16} />
            </button>
            <button className="settings-action-card" onClick={openLeadersModal}>
              <span className="settings-action-icon"><Shield size={19} /></span>
              <span><strong>Administradores</strong><small>Gerencie quem pode administrar o ministério</small></span>
              <Plus size={16} />
            </button>
            <button className="settings-action-card" onClick={() => setActiveModal('templates')}>
              <span className="settings-action-icon"><CalendarDays size={19} /></span>
              <span><strong>Modelos de roteiro</strong><small>{templates.length} {templates.length === 1 ? 'modelo salvo' : 'modelos salvos'}</small></span>
              <Plus size={16} />
            </button>
            <button className="settings-action-card" onClick={() => setActiveModal('profile')}>
              <span className="settings-action-icon"><UserRound size={19} /></span>
              <span><strong>Meu perfil no ministério</strong><small>Nome, instrumentos e aniversário</small></span>
              <Plus size={16} />
            </button>
          </div>
        </div>
      ) : (
        <div id="settings-panel-members" role="tabpanel" aria-labelledby="settings-tab-members" className="settings-members-panel">
          <div className="settings-section-title">
            <div><h2>Integrantes</h2><p>{members.length} {members.length === 1 ? 'pessoa cadastrada' : 'pessoas cadastradas'} no ministério.</p></div>
          </div>
          {members.length ? (
            <div className="settings-member-list">
              {members.map((member) => (
                <article className={`settings-member-row ${member.active ? '' : 'inactive'}`} key={member.id}>
                  <span className="birthday-avatar">{initials(member.name)}</span>
                  <div className="settings-member-details">
                    <div className="settings-member-name">
                      <strong>{member.name}</strong>
                      {member.perfil === 'lider' && <span className="settings-leader-badge"><Crown size={11} /> Administrador</span>}
                      {!member.active && <span className="settings-inactive-badge">Inativo</span>}
                    </div>
                    <small>{member.email || 'E-mail não informado'}</small>
                    <div className="settings-function-tags">
                      {member.funcoes.length
                        ? member.funcoes.map((functionName) => <span key={functionName}>{functionName}</span>)
                        : <span className="muted-tag">Sem funções cadastradas</span>}
                    </div>
                  </div>
                  {leader && (
                    <div className="settings-member-actions">
                      <button className="outline-button" onClick={() => openMemberEditor(member)}>
                        <Settings2 size={13} /> Editar funções
                      </button>
                      {!member.active && member.id !== user.uid && (
                        <button className="settings-remove-button" disabled={isSaving} onClick={() => void removeInactiveMember(member)} aria-label={`Remover ${member.name}`}>
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="settings-empty-state"><Users size={22} /><p>Nenhum integrante cadastrado neste ministério.</p></div>
          )}
        </div>
      )}

      {activeModal && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setActiveModal(null)}>
          <section className={`dialog-card ministry-modal settings-modal settings-modal-${activeModal}`} role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
            <button className="icon-button dialog-close" onClick={() => setActiveModal(null)} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">CONFIGURAÇÕES DO MINISTÉRIO</span>

            {activeModal === 'invite' && (
              <>
                <h2 id="settings-modal-title">Convidar membros</h2>
                <p className="settings-modal-description">Compartilhe o código para que outras pessoas entrem neste ministério.</p>
                <div className="settings-invite-code"><KeyRound size={19} /><strong>{invite || 'Código indisponível'}</strong></div>
                {notice && <p className="settings-modal-copy-status" role="status">{notice}</p>}
                <div className="settings-modal-actions">
                  <button className="invite-link-button" disabled={!invite} onClick={() => void copyInviteLink()}>
                    LINK CONVITE
                  </button>
                  <button className="outline-button" disabled={!invite} onClick={() => void copyInvitation()}><Clipboard size={14} /> Copiar convite para WhatsApp</button>
                  {leader && <button className="primary-button" disabled={isSaving} onClick={() => void rotateInviteCode()}><Plus size={14} /> {isSaving ? 'Gerando…' : 'Gerar novo código'}</button>}
                </div>
              </>
            )}

            {activeModal === 'roles' && (
              <>
                <h2 id="settings-modal-title">Funções e instrumentos</h2>
                <p className="settings-modal-description">Funções padrão do ministério e opções personalizadas para sua equipe.</p>
                <div className="settings-role-list">
                  {DEFAULT_ROLES.map((functionName) => (
                    <div className="settings-role-row" key={functionName}><span className="settings-role-icon"><Music2 size={15} /></span><span>{functionName}</span><small>Padrão</small></div>
                  ))}
                  {customRoles.map((customRole) => (
                    <div className="settings-role-row" key={customRole.id}>
                      <span className="settings-role-icon"><Music2 size={15} /></span><span>{customRole.name}</span>
                      {leader && <button className="settings-remove-button" disabled={isSaving} onClick={() => void removeCustomRole(customRole.id)} aria-label={`Remover função ${customRole.name}`}><Trash2 size={14} /></button>}
                    </div>
                  ))}
                </div>
                {leader && (
                  <form className="settings-add-role-form" onSubmit={(event) => void addCustomRole(event)}>
                    <input maxLength={60} value={newRole} onChange={(event) => setNewRole(event.target.value)} placeholder="Nome da nova função" aria-label="Nome da nova função" />
                    <button className="primary-button" disabled={isSaving || !newRole.trim()}><Plus size={14} /> Adicionar</button>
                  </form>
                )}
              </>
            )}

            {activeModal === 'leaders' && (
              <>
                <h2 id="settings-modal-title">Administradores</h2>
                <p className="settings-modal-description">Escolha quem pode administrar o ministério. Mantenha pelo menos um administrador ativo.</p>
                <div className="settings-leader-list">
                  {members.map((member) => {
                    const checked = roleDrafts[member.id] ?? member.perfil === 'lider';
                    return (
                      <div className="settings-leader-row" key={member.id}>
                        <span className="birthday-avatar">{initials(member.name)}</span>
                        <span className="settings-leader-person"><strong>{member.name}</strong><small>{member.id === ownerId ? 'Criador do ministério' : member.funcoes.join(' · ') || 'Sem funções'}</small></span>
                        <button
                          type="button"
                          className={`settings-switch ${checked ? 'on' : ''}`}
                          role="switch"
                          aria-checked={checked}
                          aria-label={`Administrador: ${member.name}`}
                          disabled={!leader || member.id === ownerId || member.role === 'owner' || !member.active}
                          onClick={() => setRoleDrafts((current) => ({ ...current, [member.id]: !checked }))}
                        ><span /></button>
                      </div>
                    );
                  })}
                </div>
                {leader && <div className="settings-modal-footer"><button className="primary-button" disabled={isSaving} onClick={() => void saveLeadership()}><Save size={14} /> {isSaving ? 'Salvando…' : 'Salvar alterações'}</button></div>}
              </>
            )}

            {activeModal === 'templates' && (
              <>
                <h2 id="settings-modal-title">Modelos de roteiro</h2>
                <p className="settings-modal-description">Salve estruturas que poderão ser aplicadas ao criar novas escalas.</p>
                {leader && (
                  <form className="auth-form settings-template-form" onSubmit={(event) => void saveTemplate(event)}>
                    <label>Nome do modelo<input required maxLength={100} value={templateTitle} onChange={(event) => setTemplateTitle(event.target.value)} placeholder="Culto Domingo à Noite" /></label>
                    <label>Itens do roteiro
                      <textarea required rows={5} value={templateText} onChange={(event) => setTemplateText(event.target.value)} placeholder={`momento|Oração Inicial|5
música|Louvor 1|5
música|Louvor 2|5
música|Louvor 3|5
momento|Ofertas|5
momento|Palavra|30`} />
                      <small>Uma linha por item: <code>momento|Oração Inicial|5</code> ou <code>música|Louvor 1|5</code> (duração em minutos).</small>
                    </label>
                    <div className="settings-template-form-actions">
                      <button className="primary-button auth-submit" disabled={isSaving}><Save size={14} /> {editingTemplateId ? 'Atualizar modelo' : 'Salvar modelo'}</button>
                      {editingTemplateId && <button type="button" className="text-button" onClick={() => { setEditingTemplateId(null); setTemplateTitle(''); setTemplateText(''); }}>Cancelar edição</button>}
                    </div>
                  </form>
                )}
                <div className="settings-template-list">
                  {templates.length ? templates.map((template) => (
                    <article className="settings-template-row" key={template.id}>
                      <div><strong>{template.title}</strong><small>{template.items.length} itens · {template.items.reduce((total, item) => total + item.duration, 0)} min</small></div>
                      {leader && (
                        <div className="settings-template-actions">
                          <button className="settings-edit-button" disabled={isSaving} onClick={() => editTemplate(template)} aria-label={`Editar modelo ${template.title}`}><Pencil size={14} /></button>
                          <button className="settings-remove-button" disabled={isSaving} onClick={() => void deleteTemplate(template.id)} aria-label={`Remover modelo ${template.title}`}><Trash2 size={14} /></button>
                        </div>
                      )}
                    </article>
                  )) : <p className="settings-modal-empty">Nenhum modelo de roteiro salvo ainda.</p>}
                </div>
              </>
            )}

            {activeModal === 'profile' && (
              <>
                <h2 id="settings-modal-title">Meu perfil no ministério</h2>
                <p className="settings-modal-description">Atualize como você aparece para os outros integrantes.</p>
                <form className="auth-form settings-profile-form" onSubmit={(event) => void saveOwnProfile(event)}>
                  <label>Nome de exibição<input required maxLength={100} value={profileName} onChange={(event) => setProfileName(event.target.value)} /></label>
                  <fieldset className="settings-function-picker">
                    <legend>Minhas funções e instrumentos</legend>
                    <div>{functionOptions.map((functionName) => (
                      <label key={functionName}>
                        <input type="checkbox" checked={profileFunctions.includes(functionName)} onChange={() => toggleFunction(functionName, profileFunctions, setProfileFunctions)} />
                        <span>{functionName}</span>
                      </label>
                    ))}</div>
                  </fieldset>
                  <label>Data de nascimento<input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} /></label>
                  <button className="primary-button auth-submit" disabled={isSaving}><Save size={14} /> {isSaving ? 'Salvando…' : 'Salvar perfil'}</button>
                </form>
              </>
            )}
          </section>
        </div>
      )}

      {editingMember && (
        <div className="modal-backdrop ministry-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setEditingMember(null)}>
          <section className="dialog-card ministry-modal settings-modal settings-member-edit-modal" role="dialog" aria-modal="true" aria-labelledby="member-edit-title">
            <button className="icon-button dialog-close" onClick={() => setEditingMember(null)} aria-label="Fechar"><X size={18} /></button>
            <span className="eyebrow">EQUIPE DO MINISTÉRIO</span>
            <h2 id="member-edit-title">Funções de {editingMember.name}</h2>
            <p className="settings-modal-description">Selecione as funções e instrumentos deste integrante.</p>
            <div className="settings-function-picker"><div>{functionOptions.map((functionName) => (
              <label key={functionName}>
                <input type="checkbox" checked={memberFunctions.includes(functionName)} onChange={() => toggleFunction(functionName, memberFunctions, setMemberFunctions)} />
                <span>{functionName}</span>
              </label>
            ))}</div></div>
            <div className="settings-modal-footer"><button className="primary-button" disabled={isSaving} onClick={() => void saveMemberFunctions()}><Save size={14} /> {isSaving ? 'Salvando…' : 'Salvar funções'}</button></div>
          </section>
        </div>
      )}
    </section>
  );
}
