import { initializeApp, getApps } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCredential,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const PRIMARY_OWNER_EMAIL = 'dapoojary9@gmail.com';

export const WORKSPACE_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

interface DesktopAppBridge {
  isElectron?: boolean;
  platform?: string;
  openExternalAuth?: (url: string) => Promise<boolean>;
  focusWindow?: () => Promise<boolean>;
}

function getDesktopBridge(): DesktopAppBridge | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { desktopApp?: DesktopAppBridge }).desktopApp;
}

export function isElectronDesktop(): boolean {
  return Boolean(getDesktopBridge()?.isElectron);
}

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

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

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

const provider = new GoogleAuthProvider();
for (const scope of WORKSPACE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Keep Google Sheets OAuth access token strictly in memory
let cachedAccessToken: string | null = null;
let activeDesktopAuthAbort: AbortController | null = null;

export const initAuth = (onUserChange: (user: User | null) => void) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (!user) {
      cachedAccessToken = null;
    }
    onUserChange(user);
  });
};

export const browserPopupGoogleSignIn = async (): Promise<{
  user: User;
  accessToken: string | null;
  googleIdToken: string | null;
  idToken: string;
}> => {
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedAccessToken = credential?.accessToken ?? null;
  const idToken = await result.user.getIdToken();
  return {
    user: result.user,
    accessToken: cachedAccessToken,
    googleIdToken: credential?.idToken ?? null,
    idToken,
  };
};

export const cancelDesktopGoogleSignIn = () => {
  if (activeDesktopAuthAbort) {
    activeDesktopAuthAbort.abort();
    activeDesktopAuthAbort = null;
  }
};

export const googleSignIn = async (): Promise<{
  user: User;
  accessToken: string | null;
  idToken: string;
}> => {
  const desktop = getDesktopBridge();
  if (desktop?.isElectron && desktop.openExternalAuth) {
    cancelDesktopGoogleSignIn();
    const controller = new AbortController();
    activeDesktopAuthAbort = controller;

    try {
      const startRes = await fetch('/desktop-auth/start', {
        method: 'POST',
        signal: controller.signal,
      });
      if (!startRes.ok) {
        const errBody = (await startRes.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || 'Could not start desktop Google Sign-In.');
      }
      const { nonce, authUrl } = (await startRes.json()) as {
        nonce: string;
        authUrl: string;
      };

      await desktop.openExternalAuth(authUrl);

      const deadline = Date.now() + 3 * 60 * 1000;
      while (Date.now() < deadline) {
        if (controller.signal.aborted) {
          throw new Error('Google Sign-In was cancelled.');
        }

        await new Promise<void>((resolve, reject) => {
          const timer = window.setTimeout(resolve, 900);
          controller.signal.addEventListener(
            'abort',
            () => {
              window.clearTimeout(timer);
              reject(new Error('Google Sign-In was cancelled.'));
            },
            { once: true }
          );
        });

        const pollRes = await fetch(
          `/desktop-auth/status?nonce=${encodeURIComponent(nonce)}`,
          { signal: controller.signal }
        );
        if (!pollRes.ok) {
          throw new Error('Failed while waiting for browser sign-in.');
        }

        const statusData = (await pollRes.json()) as {
          status: 'pending' | 'ready' | 'expired';
          googleIdToken?: string | null;
          accessToken?: string | null;
        };

        if (statusData.status === 'expired') {
          throw new Error('Sign-in timed out. Click Continue with Google to try again.');
        }

        if (statusData.status === 'ready') {
          const cred = GoogleAuthProvider.credential(
            statusData.googleIdToken ?? undefined,
            statusData.accessToken ?? undefined
          );
          const userCredential = await signInWithCredential(auth, cred);
          cachedAccessToken = statusData.accessToken ?? null;
          await desktop.focusWindow?.().catch(() => {});
          const idToken = await userCredential.user.getIdToken();
          return {
            user: userCredential.user,
            accessToken: cachedAccessToken,
            idToken,
          };
        }
      }

      throw new Error('Sign-in timed out. Click Continue with Google to try again.');
    } finally {
      if (activeDesktopAuthAbort === controller) {
        activeDesktopAuthAbort = null;
      }
    }
  }

  const browserRes = await browserPopupGoogleSignIn();
  return {
    user: browserRes.user,
    accessToken: browserRes.accessToken,
    idToken: browserRes.idToken,
  };
};

export const getIdToken = async (forceRefresh = false): Promise<string | null> => {
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const hasAccessToken = (): boolean => {
  return Boolean(cachedAccessToken);
};

export const clearAccessToken = () => {
  cachedAccessToken = null;
};

export const logout = async () => {
  cancelDesktopGoogleSignIn();
  cachedAccessToken = null;
  await auth.signOut();
};

export interface VerifiedSessionInfo {
  authorized: boolean;
  email: string;
  isPrimaryOwner: boolean;
  primaryOwnerEmail: string;
}

export async function checkFirestoreAuthorizedUser(
  user: User
): Promise<VerifiedSessionInfo> {
  const email = user.email?.trim().toLowerCase() || '';
  if (!email || !user.emailVerified) {
    return {
      authorized: false,
      email,
      isPrimaryOwner: false,
      primaryOwnerEmail: PRIMARY_OWNER_EMAIL,
    };
  }

  if (email === PRIMARY_OWNER_EMAIL) {
    return {
      authorized: true,
      email,
      isPrimaryOwner: true,
      primaryOwnerEmail: PRIMARY_OWNER_EMAIL,
    };
  }

  const accessPath = `access/${email}`;
  try {
    const snap = await getDoc(doc(db, 'access', email));
    const authorized = snap.exists() && snap.data()?.enabled === true;
    return {
      authorized,
      email,
      isPrimaryOwner: false,
      primaryOwnerEmail: PRIMARY_OWNER_EMAIL,
    };
  } catch (err) {
    const code = (err as { code?: string } | null)?.code || '';
    const msg = err instanceof Error ? err.message.toLowerCase() : '';
    if (code === 'permission-denied' || msg.includes('insufficient permissions')) {
      return {
        authorized: false,
        email,
        isPrimaryOwner: false,
        primaryOwnerEmail: PRIMARY_OWNER_EMAIL,
      };
    }
    throw err;
  }
}
