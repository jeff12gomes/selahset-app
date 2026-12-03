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
  churchName: string | null;
  churchRole: 'owner' | 'member' | null;
  inviteCode: string | null;
}

type AuthStatus = 'loading' | 'unauthenticated' | 'ready' | 'error';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  status: AuthStatus;
  error: string | null;
  retryProfile: () => Promise<void>;
  clearError: () => void;
  createChurch: (name: string) => Promise<boolean>;
  joinChurch: (code: string) => Promise<boolean>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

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

function inviteCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

function readProfile(data: Record<string, unknown>): UserProfile {
  return {
    churchId: typeof data.churchId === 'string' ? data.churchId : null,
    churchName: typeof data.churchName === 'string' ? data.churchName : null,
    churchRole:
      data.churchRole === 'owner' || data.churchRole === 'member'
        ? data.churchRole
        : null,
    inviteCode: typeof data.inviteCode === 'string' ? data.inviteCode : null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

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

      if (request === requestId.current) {
        setProfile(nextProfile);
        setStatus('ready');
      }
    } catch (loadError) {
      if (request === requestId.current) {
        setProfile(null);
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
            createdAt: serverTimestamp(),
          });
          transaction.set(inviteRef, {
            churchId: churchRef.id,
            createdAt: serverTimestamp(),
          });
          transaction.set(
            profileRef,
            {
              churchId: churchRef.id,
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
          churchName,
          churchRole: 'owner',
          inviteCode: code,
        };
      }),
    [updateProfile],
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
          const churchSnapshot = await transaction.get(churchRef);
          if (!churchSnapshot.exists()) {
            throw new Error('O ministério deste convite não foi encontrado.');
          }

          const churchName =
            typeof churchSnapshot.data().name === 'string'
              ? churchSnapshot.data().name
              : 'Ministério';

          transaction.update(churchRef, {
            memberIds: arrayUnion(currentUser.uid),
          });
          transaction.set(
            profileRef,
            {
              churchId,
              churchName,
              churchRole: 'member',
              inviteCode: null,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
          nextProfile = {
            churchId,
            churchName,
            churchRole: 'member',
            inviteCode: null,
          };
        });

        if (!nextProfile) throw new Error('Não foi possível concluir a entrada no ministério.');
        return nextProfile;
      }),
    [updateProfile],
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

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        status,
        error,
        retryProfile,
        clearError: () => setError(null),
        createChurch,
        joinChurch,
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
