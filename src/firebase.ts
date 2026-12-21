import { getApp, getApps, initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
function createFirestoreClient() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          localCache: memoryLocalCache(),
          experimentalAutoDetectLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}
export const db = createFirestoreClient();
export const auth = getAuth(app);
export { firebaseConfig };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function extractFriendlyFirestoreError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const combined = `${code} ${raw}`.toLowerCase();

  if (combined.includes('auth/operation-not-allowed')) {
    return 'Enable "Email/Password" in Firebase Console → Authentication → Sign-in method, then try again.';
  }
  if (
    combined.includes('auth/invalid-credential') ||
    combined.includes('auth/wrong-password') ||
    combined.includes('auth/user-not-found')
  ) {
    return 'Invalid username/email or password.';
  }
  if (combined.includes('auth/invalid-email')) {
    return 'Please enter a valid username or email address.';
  }
  if (combined.includes('auth/email-already-in-use')) {
    return 'An account with this email or username already exists.';
  }
  if (combined.includes('auth/weak-password')) {
    return 'Password must be at least 6 characters.';
  }
  if (combined.includes('auth/too-many-requests')) {
    return 'Too many failed attempts. Please wait a moment and try again.';
  }
  if (combined.includes('auth/user-disabled')) {
    return 'This account has been disabled.';
  }
  if (combined.includes('auth/network-request-failed')) {
    return 'Network error. Please check your internet connection.';
  }

  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (typeof parsed.error === 'string' && parsed.error.length > 0) {
      if (
        parsed.error.toLowerCase().includes('missing or insufficient permissions') ||
        parsed.error.toLowerCase().includes('permission-denied')
      ) {
        const email = parsed.authInfo?.email || auth.currentUser?.email;
        return email
          ? `Account ${email} does not have permission on database ${firebaseConfig.firestoreDatabaseId}.`
          : `Missing Firestore permissions on database ${firebaseConfig.firestoreDatabaseId}.`;
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return raw;
}

export function isFirestorePermissionError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    raw.includes('missing or insufficient permissions') ||
    raw.includes('permission-denied') ||
    raw.includes('permission_denied')
  );
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && navigator.onLine !== false) {
  void testConnection();
}

export function normalizeAuthEmail(identifier: string, fallbackEmail?: string): string {
  const clean = identifier.trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  if (fallbackEmail && fallbackEmail.includes('@')) {
    return fallbackEmail.trim().toLowerCase();
  }
  const safeUser = clean.replace(/[^a-z0-9._-]/g, '');
  return `${safeUser}@sahanxamuul.app`;
}

export async function signInWithCredentials(
  identifier: string,
  password: string,
  resolvedEmail?: string
): Promise<User> {
  const authEmail = normalizeAuthEmail(identifier, resolvedEmail);
  if (!authEmail) {
    throw new Error('Please enter your username or email.');
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, authEmail, password);
    return cred.user;
  } catch (err) {
    throw new Error(extractFriendlyFirestoreError(err));
  }
}

export async function registerAccountWithCredentials(params: {
  fullName: string;
  username: string;
  email?: string;
  password: string;
}): Promise<User> {
  const authEmail = normalizeAuthEmail(
    params.email && params.email.includes('@') ? params.email : params.username
  );
  if (!authEmail) {
    throw new Error('Please provide a valid username or email.');
  }
  try {
    const cred = await createUserWithEmailAndPassword(auth, authEmail, params.password);
    if (params.fullName.trim()) {
      await updateProfile(cred.user, { displayName: params.fullName.trim() });
    }
    return cred.user;
  } catch (err) {
    throw new Error(extractFriendlyFirestoreError(err));
  }
}

/**
 * Creates a Firebase Auth account for a new staff member using a secondary app
 * instance so the currently logged-in admin is NOT signed out.
 * Passwords are never saved into Firestore or localStorage.
 */
export async function provisionStaffAuthAccount(params: {
  email: string;
  password: string;
  fullName: string;
}): Promise<string> {
  let secondary: FirebaseApp | null = null;
  try {
    const name = `SahanProvision_${Date.now()}`;
    secondary = initializeApp(firebaseConfig, name);
    const secondaryAuth = getAuth(secondary);
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      params.email.trim().toLowerCase(),
      params.password
    );
    if (params.fullName.trim()) {
      await updateProfile(cred.user, { displayName: params.fullName.trim() });
    }
    const uid = cred.user.uid;
    await signOut(secondaryAuth);
    return uid;
  } catch (err) {
    throw new Error(extractFriendlyFirestoreError(err));
  } finally {
    if (secondary) {
      try {
        await deleteApp(secondary);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(
  callback: (user: User | null, authReady: boolean) => void
): Unsubscribe {
  return onAuthStateChanged(auth, (user) => {
    callback(user, true);
  });
}
