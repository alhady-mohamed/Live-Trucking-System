import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
function createFirestoreClient() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: memoryLocalCache(),
        experimentalForceLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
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

  if (combined.includes('auth/popup-closed-by-user')) {
    return 'Google sign-in popup was closed before completing authentication.';
  }
  if (combined.includes('auth/popup-blocked')) {
    return 'Browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
  }
  if (combined.includes('auth/cancelled-popup-request')) {
    return 'A Google sign-in window is already open. Please complete or close it before trying again.';
  }
  if (combined.includes('auth/unauthorized-domain')) {
    return 'This preview domain is not yet authorized in Firebase Authentication.';
  }
  if (combined.includes('auth/web-storage-unsupported')) {
    return 'Third-party browser storage is blocked. Enable site storage/cookies for Google sign-in and retry.';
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
          ? `Account ${email} does not have admin permission on database ${firebaseConfig.firestoreDatabaseId}. Sign in with the project owner Google account.`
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

let pendingGoogleSignIn: Promise<User> | null = null;

export async function signInWithGoogle(): Promise<User> {
  if (pendingGoogleSignIn) {
    return pendingGoogleSignIn;
  }

  const run = (async () => {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      const cred = await signInWithPopup(auth, provider);
      return cred.user;
    } catch (err) {
      if (auth.currentUser?.emailVerified) {
        return auth.currentUser;
      }
      throw new Error(extractFriendlyFirestoreError(err));
    } finally {
      pendingGoogleSignIn = null;
    }
  })();

  pendingGoogleSignIn = run;
  return run;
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
