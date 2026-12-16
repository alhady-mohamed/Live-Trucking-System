import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  auth,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  googleProvider,
} from '../firebase.ts';
import {
  fetchCloudRecordCounts,
  syncFirebaseUserProfile,
  syncWorkspaceToFirestore,
  type FirestoreSyncSummary,
} from '../lib/firestoreSync.ts';
import type {
  EpodSubmission,
  FleetVehicle,
  InventoryItem,
  LoadRequest,
  LocaleCode,
  Shipment,
  SystemSettings,
} from '../types/logistics.ts';

interface CloudCounts {
  shipments: number;
  vehicles: number;
  loadRequests: number;
  inventory: number;
  epods: number;
}

interface FirebaseContextValue {
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
  projectId: string;
  databaseId: string;
  cloudCounts: CloudCounts | null;
  lastSync: FirestoreSyncSummary | null;
  syncing: boolean;
  signInWithGoogle: (locale: LocaleCode) => Promise<FirebaseUser>;
  signOutFirebase: () => Promise<void>;
  refreshCloudCounts: () => Promise<void>;
  pushWorkspaceToCloud: (data: {
    shipments: Shipment[];
    vehicles: FleetVehicle[];
    loadRequests: LoadRequest[];
    inventory: InventoryItem[];
    epods: EpodSubmission[];
    settings?: SystemSettings | null;
  }) => Promise<FirestoreSyncSummary>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [cloudCounts, setCloudCounts] = useState<CloudCounts | null>(null);
  const [lastSync, setLastSync] = useState<FirestoreSyncSummary | null>(null);
  const [syncing, setSyncing] = useState(false);

  const refreshCloudCounts = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) {
      setCloudCounts(null);
      return;
    }
    const counts = await fetchCloudRecordCounts(current.uid);
    setCloudCounts(counts);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      setAuthReady(true);
      if (fbUser) {
        void refreshCloudCounts().catch(() => {
          // Handled via ErrorBoundary on explicit user actions
        });
      } else {
        setCloudCounts(null);
      }
    });
    return unsubscribe;
  }, [refreshCloudCounts]);

  const signInWithGoogle = useCallback(async (locale: LocaleCode): Promise<FirebaseUser> => {
    const result = await signInWithPopup(auth, googleProvider);
    await syncFirebaseUserProfile(result.user, locale);
    const counts = await fetchCloudRecordCounts(result.user.uid);
    setCloudCounts(counts);
    return result.user;
  }, []);

  const signOutFirebase = useCallback(async (): Promise<void> => {
    await signOut(auth);
    setCloudCounts(null);
    setLastSync(null);
  }, []);

  const pushWorkspaceToCloud = useCallback(
    async (data: {
      shipments: Shipment[];
      vehicles: FleetVehicle[];
      loadRequests: LoadRequest[];
      inventory: InventoryItem[];
      epods: EpodSubmission[];
      settings?: SystemSettings | null;
    }): Promise<FirestoreSyncSummary> => {
      const current = auth.currentUser;
      if (!current) {
        throw new Error('Sign in with Google (Firebase Auth) before syncing to Firestore.');
      }
      setSyncing(true);
      try {
        const summary = await syncWorkspaceToFirestore(current, data);
        setLastSync(summary);
        const counts = await fetchCloudRecordCounts(current.uid);
        setCloudCounts(counts);
        return summary;
      } finally {
        setSyncing(false);
      }
    },
    []
  );

  return (
    <FirebaseContext.Provider
      value={{
        authReady,
        firebaseUser,
        projectId: FIREBASE_PROJECT_ID,
        databaseId: FIRESTORE_DATABASE_ID,
        cloudCounts,
        lastSync,
        syncing,
        signInWithGoogle,
        signOutFirebase,
        refreshCloudCounts,
        pushWorkspaceToCloud,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase must be used inside FirebaseProvider');
  }
  return ctx;
}
