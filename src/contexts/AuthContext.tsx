import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { auth, isFirebaseConfigured } from '../lib/firebaseAuth';
import { db } from '../lib/firebase';

export interface UserProfile {
  churchId: string | null;
  churchIds: string[];
  churchName: string | null;
  churchRole: 'owner' | 'member' | 'lider' | 'admin' | null;
  inviteCode: string | null;
}

export interface MinistryMembership {
  id: string;
  name: string;
  role: 'owner' | 'member' | 'lider' | 'admin' | null;
  inviteCode: string | null;
}

export interface PendingInvite {
  code: string;
  churchId: string;
  churchName: string;
}

type AuthStatus = 'loading' | 'unauthenticated' | 'ready' | 'error';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  ministries: MinistryMembership[];
  pendingInvite: PendingInvite | null;
  activeChurchId: string | null;
  status: AuthStatus;
  error: string | null;
  inviteError: string | null;
  retryProfile: () => Promise<void>;
  clearError: () => void;
  clearPendingInvite: () => void;
  createChurch: (name: string) => Promise<boolean>;
  joinChurch: (code: string) => Promise<boolean>;
  selectMinistry: (churchId: string) => void;
  updateMinistryCache: (
    churchId: string,
    updates: Partial<Pick<MinistryMembership, 'name' | 'role' | 'inviteCode'>>,
  ) => void;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const PENDING_INVITE_KEY = 'selahset-pending-invite';

function firestoreErrorMessage(error: unknown) {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';

  if (code.includes('permission-denied')) {
    return 'O acesso ao Firestore foi negado. Verifique as permissões do banco e tente novamente.';
  }
  if (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network')
  ) {
    return 'Não foi possível conectar ao Firestore. Verifique sua conexão e tente novamente.';
  }
  if (error instanceof Error && !code) return error.message;
  if (error instanceof Error) {
    return `Não foi possível concluir a operação no Firestore: ${error.message}`;
  }
  return 'Não foi possível acessar o Firestore. Tente novamente.';
}

function readInviteCodeFromUrl() {
  const url = new URL(window.location.href);
  const hashCode = /^#\/convite\/([^/?#]+)/i.exec(url.hash)?.[1];
  const pathCode = url.pathname.split('/').filter(Boolean).at(-1);
  const rawCode = url.searchParams.get('convite') ?? hashCode ?? pathCode;
  if (!rawCode) return null;

  try {
    const code = decodeURIComponent(rawCode).trim().toUpperCase();
    return /^[A-Z0-9]{8}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

function cleanInviteCodeFromUrl() {
  const url = new URL(window.location.href);
  const basePath = new URL(import.meta.env.BASE_URL, url.origin).pathname;
  url.pathname = basePath;
  url.searchParams.delete('convite');
  if (/^#\/convite\//i.test(url.hash)) url.hash = '';
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

function readProfile(data: Record<string, unknown>): UserProfile {
  const churchId = typeof data.churchId === 'string' ? data.churchId : null;
  const churchIds = Array.isArray(data.churchIds)
    ? data.churchIds.filter((id): id is string => typeof id === 'string')
    : [];
  if (churchId && !churchIds.includes(churchId)) churchIds.unshift(churchId);

  return {
    churchId,
    churchIds,
    churchName: typeof data.churchName === 'string' ? data.churchName : null,
    churchRole:
      data.churchRole === 'owner' ||
      data.churchRole === 'member' ||
      data.churchRole === 'lider' ||
      data.churchRole === 'admin'
        ? data.churchRole
        : null,
    inviteCode: typeof data.inviteCode === 'string' ? data.inviteCode : null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [ministries, setMinistries] = useState<MinistryMembership[]>([]);
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(null);
  const [activeChurchId, setActiveChurchId] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const urlCode = readInviteCodeFromUrl();
    const storedCode = urlCode ?? sessionStorage.getItem(PENDING_INVITE_KEY);
    if (!storedCode) return;
    const code: string = storedCode;

    if (urlCode) {
      sessionStorage.setItem(PENDING_INVITE_KEY, urlCode);
      cleanInviteCodeFromUrl();
    }

    let active = true;
    setInviteError(null);
    async function loadInvite() {
      try {
        const inviteSnapshot = await getDoc(doc(db, 'churchInvites', code));
        if (!inviteSnapshot.exists()) {
          throw new Error('Código de convite inválido ou expirado.');
        }

        const inviteData = inviteSnapshot.data();
        const churchId = inviteData.churchId;
        if (typeof churchId !== 'string') {
          throw new Error('Este código de convite não está vinculado a um ministério.');
        }

        let churchName =
          typeof inviteData.churchName === 'string' ? inviteData.churchName : '';
        if (!churchName) {
          const churchSnapshot = await getDoc(doc(db, 'churches', churchId));
          if (!churchSnapshot.exists()) {
            throw new Error('O ministério deste convite não foi encontrado.');
          }
          const churchData = churchSnapshot.data();
          churchName = typeof churchData.name === 'string' ? churchData.name : '';
        }
        if (active) {
          setPendingInvite({
            code,
            churchId,
            churchName: churchName || 'Ministério',
          });
        }
      } catch (inviteLoadError) {
        if (active) {
          setInviteError(firestoreErrorMessage(inviteLoadError));
          sessionStorage.removeItem(PENDING_INVITE_KEY);
        }
      }
    }

    void loadInvite();
    return () => {
      active = false;
    };
  }, []);

  const loadProfile = useCallback(async (currentUser: User) => {
    const request = ++requestId.current;
    setStatus('loading');
    setError(null);

    try {
      const profileRef = doc(db, 'users', currentUser.uid);
      const snapshot = await getDoc(profileRef);
      let nextProfile: UserProfile;

      if (snapshot.exists()) {
        nextProfile = readProfile(snapshot.data());
      } else {
        nextProfile = {
          churchId: null,
          churchIds: [],
          churchName: null,
          churchRole: null,
          inviteCode: null,
        };
        await setDoc(profileRef, {
          email: currentUser.email ?? '',
          displayName: currentUser.displayName ?? '',
          ...nextProfile,
          createdAt: serverTimestamp(),
        });
      }

      const nextMinistries = await Promise.all(
        nextProfile.churchIds.map(async (churchId): Promise<MinistryMembership> => {
          const [churchSnapshot, memberSnapshot] = await Promise.all([
            getDoc(doc(db, 'churches', churchId)),
            getDoc(doc(db, 'churches', churchId, 'members', currentUser.uid)),
          ]);
          const churchData = churchSnapshot.exists() ? churchSnapshot.data() : {};
          let memberData = memberSnapshot.exists() ? memberSnapshot.data() : {};
          if (!memberSnapshot.exists() && churchSnapshot.exists()) {
            const fallbackRole =
              churchData.ownerId === currentUser.uid
                ? 'owner'
                : churchId === nextProfile.churchId
                  ? nextProfile.churchRole ?? 'member'
                  : 'member';
            const memberRef = doc(db, 'churches', churchId, 'members', currentUser.uid);
            const churchRef = doc(db, 'churches', churchId);
            memberData = await runTransaction(db, async (transaction) => {
              const [currentMember, currentChurch] = await Promise.all([
                transaction.get(memberRef),
                transaction.get(churchRef),
              ]);
              if (currentMember.exists()) return currentMember.data();
              if (!currentChurch.exists()) {
                throw new Error('O ministério vinculado à sua conta não foi encontrado.');
              }
              const member = {
                uid: currentUser.uid,
                name: currentUser.displayName ?? currentUser.email?.split('@')[0] ?? '',
                nome: currentUser.displayName ?? currentUser.email?.split('@')[0] ?? '',
                email: currentUser.email ?? '',
                funcoes: ['Ministro'],
                role: fallbackRole,
                perfil:
                  fallbackRole === 'owner' ||
                  fallbackRole === 'lider' ||
                  fallbackRole === 'admin'
                    ? 'lider'
                    : 'membro',
                ativo: true,
                createdAt: serverTimestamp(),
              };
              transaction.set(memberRef, member);
              transaction.update(churchRef, {
                memberIds: arrayUnion(currentUser.uid),
              });
              return member;
            });
          }
          const candidateRole =
            memberData.role ??
            (memberData.perfil === 'lider'
              ? 'lider'
              : memberData.perfil === 'membro'
                ? 'member'
                : churchData.role);
          const role =
            candidateRole === 'owner' ||
            candidateRole === 'member' ||
            candidateRole === 'lider' ||
            candidateRole === 'admin'
              ? candidateRole
              : churchData.ownerId === currentUser.uid
                ? 'owner'
                : churchId === nextProfile.churchId
                  ? nextProfile.churchRole
                  : null;

          return {
            id: churchId,
            name:
              typeof churchData.name === 'string'
                ? churchData.name
                : churchId === nextProfile.churchId
                  ? nextProfile.churchName ?? 'Ministério'
                  : 'Ministério',
            role,
            inviteCode:
              typeof churchData.inviteCode === 'string'
                ? churchData.inviteCode
                : churchId === nextProfile.churchId
                  ? nextProfile.inviteCode
                  : null,
          };
        }),
      );

      if (request === requestId.current) {
        setProfile(nextProfile);
        setMinistries(nextMinistries);
        const storedChurchId = localStorage.getItem(
          `selahset-active-church:${currentUser.uid}`,
        );
        setActiveChurchId(
          nextMinistries.some((ministry) => ministry.id === storedChurchId)
            ? storedChurchId
            : nextProfile.churchId ?? nextMinistries[0]?.id ?? null,
        );
        setStatus('ready');
      }
    } catch (loadError) {
      if (request === requestId.current) {
        setProfile(null);
        setMinistries([]);
        setActiveChurchId(null);
        setStatus('error');
        setError(firestoreErrorMessage(loadError));
      }
    }
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setStatus('unauthenticated');
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      requestId.current += 1;
      setUser(nextUser);
      setProfile(null);
      setMinistries([]);
      setActiveChurchId(null);
      setError(null);

      if (nextUser) {
        void loadProfile(nextUser);
      } else {
        setStatus('unauthenticated');
      }
    });

    return () => {
      requestId.current += 1;
      unsubscribe();
    };
  }, [loadProfile]);

  const retryProfile = useCallback(async () => {
    if (user) await loadProfile(user);
  }, [loadProfile, user]);

  const clearPendingInvite = useCallback(() => {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    setPendingInvite(null);
  }, []);

  const updateProfile = useCallback(
    async (operation: (currentUser: User) => Promise<UserProfile>) => {
      if (!user) {
        setError('Entre novamente para continuar.');
        return false;
      }

      setError(null);
      try {
        const nextProfile = await operation(user);
        setProfile(nextProfile);
        if (nextProfile.churchId) {
          setMinistries((current) => {
            const existing = current.find(
              (ministry) => ministry.id === nextProfile.churchId,
            );
            const ministry: MinistryMembership = {
              id: nextProfile.churchId!,
              name: nextProfile.churchName ?? 'Ministério',
              role: nextProfile.churchRole,
              inviteCode: nextProfile.inviteCode,
            };
            return existing
              ? current.map((item) => (item.id === ministry.id ? ministry : item))
              : [...current, ministry];
          });
          localStorage.setItem(
            `selahset-active-church:${user.uid}`,
            nextProfile.churchId,
          );
          setActiveChurchId(nextProfile.churchId);
        }
        setStatus('ready');
        return true;
      } catch (operationError) {
        setError(firestoreErrorMessage(operationError));
        return false;
      }
    },
    [user],
  );

  const createChurch = useCallback(
    (name: string) =>
      updateProfile(async (currentUser) => {
        const churchName = name.trim();
        if (!churchName) throw new Error('Informe o nome do ministério ou igreja.');

        const churchRef = doc(collection(db, 'churches'));
        const profileRef = doc(db, 'users', currentUser.uid);
        const code = inviteCode();
        const inviteRef = doc(db, 'churchInvites', code);

        await runTransaction(db, async (transaction) => {
          const inviteSnapshot = await transaction.get(inviteRef);
          if (inviteSnapshot.exists()) {
            throw new Error('Não foi possível gerar um código único. Tente novamente.');
          }

          transaction.set(churchRef, {
            name: churchName,
            ownerId: currentUser.uid,
            memberIds: [currentUser.uid],
            inviteCode: code,
            createdAt: serverTimestamp(),
          });
          transaction.set(
            doc(db, 'churches', churchRef.id, 'members', currentUser.uid),
            {
              uid: currentUser.uid,
              name: currentUser.displayName ?? currentUser.email?.split('@')[0] ?? '',
              nome: currentUser.displayName ?? currentUser.email?.split('@')[0] ?? '',
              email: currentUser.email ?? '',
              funcoes: ['Ministro'],
              role: 'owner',
              perfil: 'lider',
              ativo: true,
              createdAt: serverTimestamp(),
            },
          );
          transaction.set(inviteRef, {
            churchId: churchRef.id,
            churchName,
            createdAt: serverTimestamp(),
          });
          transaction.set(
            profileRef,
            {
              churchId: churchRef.id,
              churchIds: arrayUnion(churchRef.id),
              churchName,
              churchRole: 'owner',
              inviteCode: code,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        });

        return {
          churchId: churchRef.id,
          churchIds: [...new Set([...(profile?.churchIds ?? []), churchRef.id])],
          churchName,
          churchRole: 'owner',
          inviteCode: code,
        };
      }),
    [profile?.churchIds, updateProfile],
  );

  const joinChurch = useCallback(
    (code: string) =>
      updateProfile(async (currentUser) => {
        const normalizedCode = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!normalizedCode) throw new Error('Informe o código de convite.');

        const inviteRef = doc(db, 'churchInvites', normalizedCode);
        const profileRef = doc(db, 'users', currentUser.uid);
        let nextProfile: UserProfile | null = null;

        await runTransaction(db, async (transaction) => {
          const inviteSnapshot = await transaction.get(inviteRef);
          if (!inviteSnapshot.exists()) {
            throw new Error('Código de convite inválido ou expirado.');
          }

          const churchId = inviteSnapshot.data().churchId;
          if (typeof churchId !== 'string') {
            throw new Error('Este código de convite não está vinculado a um ministério.');
          }

          const churchRef = doc(db, 'churches', churchId);
          const memberRef = doc(db, 'churches', churchId, 'members', currentUser.uid);
          const churchSnapshot = await transaction.get(churchRef);
          const memberSnapshot = await transaction.get(memberRef);
          if (!churchSnapshot.exists()) {
            throw new Error('O ministério deste convite não foi encontrado.');
          }

          const churchName =
            typeof churchSnapshot.data().name === 'string'
              ? churchSnapshot.data().name
              : 'Ministério';
          const existingMember = memberSnapshot.exists() ? memberSnapshot.data() : {};
          const existingRole =
            existingMember.role === 'owner' ||
            existingMember.role === 'member' ||
            existingMember.role === 'lider' ||
            existingMember.role === 'admin'
              ? existingMember.role
              : existingMember.perfil === 'lider'
                ? 'lider'
                : 'member';

          transaction.update(churchRef, {
            memberIds: arrayUnion(currentUser.uid),
          });
          transaction.set(
            memberRef,
            {
              uid: currentUser.uid,
              name:
                currentUser.displayName ??
                existingMember.name ??
                existingMember.nome ??
                currentUser.email?.split('@')[0] ??
                '',
              nome:
                currentUser.displayName ??
                existingMember.nome ??
                existingMember.name ??
                currentUser.email?.split('@')[0] ??
                '',
              email: currentUser.email ?? '',
              funcoes: Array.isArray(existingMember.funcoes)
                ? existingMember.funcoes
                : ['Ministro'],
              role: existingRole,
              perfil:
                existingRole === 'owner' ||
                existingRole === 'lider' ||
                existingRole === 'admin'
                  ? 'lider'
                  : 'membro',
              ativo: true,
              createdAt: memberSnapshot.exists()
                ? existingMember.createdAt ?? serverTimestamp()
                : serverTimestamp(),
            },
            { merge: true },
          );
          transaction.set(
            profileRef,
            {
              churchId,
              churchIds: arrayUnion(churchId),
              churchName,
              churchRole: existingRole,
              inviteCode: null,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
          nextProfile = {
            churchId,
            churchIds: [...new Set([...(profile?.churchIds ?? []), churchId])],
            churchName,
            churchRole: existingRole,
            inviteCode: null,
          };
        });

        if (!nextProfile) throw new Error('Não foi possível concluir a entrada no ministério.');
        return nextProfile;
      }),
    [profile?.churchIds, updateProfile],
  );

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      setError(null);
    } catch (signOutError) {
      setError(
        `Não foi possível sair da conta: ${
          signOutError instanceof Error ? signOutError.message : 'Tente novamente.'
        }`,
      );
    }
  }, []);

  const selectMinistry = useCallback(
    (churchId: string) => {
      if (!user || !ministries.some((ministry) => ministry.id === churchId)) return;
      localStorage.setItem(`selahset-active-church:${user.uid}`, churchId);
      setActiveChurchId(churchId);
    },
    [ministries, user],
  );

  const updateMinistryCache = useCallback(
    (
      churchId: string,
      updates: Partial<Pick<MinistryMembership, 'name' | 'role' | 'inviteCode'>>,
    ) => {
      setMinistries((current) =>
        current.map((ministry) =>
          ministry.id === churchId ? { ...ministry, ...updates } : ministry,
        ),
      );
      setProfile((current) => {
        if (!current || current.churchId !== churchId) return current;
        return {
          ...current,
          ...(updates.name !== undefined ? { churchName: updates.name } : {}),
          ...(updates.role !== undefined ? { churchRole: updates.role } : {}),
          ...(updates.inviteCode !== undefined ? { inviteCode: updates.inviteCode } : {}),
        };
      });
    },
    [],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        ministries,
        pendingInvite,
        activeChurchId,
        status,
        error,
        inviteError,
        retryProfile,
        clearError: () => {
          setError(null);
          setInviteError(null);
        },
        clearPendingInvite,
        createChurch,
        joinChurch,
        selectMinistry,
        updateMinistryCache,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth deve ser usado dentro de AuthProvider.');
  return context;
}
