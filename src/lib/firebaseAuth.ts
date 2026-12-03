import { getAuth } from 'firebase/auth';
import { app, isFirebaseConfigured } from './firebaseApp';

export { isFirebaseConfigured };
export const auth = getAuth(app);
