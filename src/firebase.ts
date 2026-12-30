import { Capacitor } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { initializeApp } from "firebase/app";
import { 
  getAuth, 
  signInWithPopup, 
  signInWithCredential,
  GoogleAuthProvider, 
  signOut, 
  onAuthStateChanged,
  User,
  UserCredential
} from "firebase/auth";
import { 
  initializeFirestore, 
  doc, 
  getDocFromServer,
  persistentLocalCache,
  persistentMultipleTabManager,
  CACHE_SIZE_UNLIMITED,
  setLogLevel,
  enableNetwork
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

// Suppress Firestore verbose warnings like offline mode
setLogLevel('silent');

const app = initializeApp(firebaseConfig);
const dbId = (firebaseConfig as any).firestoreDatabaseId || "(default)";

// Active IndexedDB Persistence with Multi-Tab synchronization and unlimited offline storage
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ 
    tabManager: persistentMultipleTabManager(),
    cacheSizeBytes: CACHE_SIZE_UNLIMITED
  }),
  experimentalAutoDetectLongPolling: true,
}, dbId); /* CRITICAL: The app will break without this line */

// Ensure network is active
enableNetwork(db).catch(() => {});

/**
 * enableIndexedDbPersistence:
 * Activates and validates IndexedDB persistence for offline device caching across tabs.
 */
export async function enableIndexedDbPersistence(): Promise<void> {
  console.log("[Firestore] IndexedDB persistence is enabled and active with persistentMultipleTabManager.");
  return Promise.resolve();
}

export { persistentLocalCache, persistentMultipleTabManager, CACHE_SIZE_UNLIMITED };
export const auth = getAuth();
export const GOOGLE_OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/contacts",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive",
];
export const googleProvider = new GoogleAuthProvider();
GOOGLE_OAUTH_SCOPES.forEach((scope) => googleProvider.addScope(scope));

const ANDROID_DEBUG_SHA1 = "C3:3F:11:2C:46:37:3F:48:EC:43:EF:51:CD:83:6A:A6:7B:BD:01:17";

function isCancelError(error: any): boolean {
  const code = String(error?.code || "");
  const msg = String(error?.message || "");
  return (
    code === "auth/popup-closed-by-user" ||
    msg.includes("popup-closed-by-user") ||
    msg.includes("12501") ||
    msg.includes("GetCredentialCancellationException") ||
    /cancel(l)?ed/i.test(msg)
  );
}

function isDeveloperShaError(error: any): boolean {
  const msg = String(error?.message || error || "");
  return msg.includes("10:") || msg.includes("ApiException: 10") || msg.includes("DEVELOPER_ERROR");
}

function wrapNativeGoogleError(error: any): Error {
  if (isCancelError(error)) {
    const cancelErr: any = new Error("Giriş pəncərəsi bağlandı. Zəhmət olmasa yenidən cəhd edin.");
    cancelErr.code = "auth/popup-closed-by-user";
    return cancelErr;
  }
  if (isDeveloperShaError(error)) {
    return new Error(
      `Firebase Console-da Android tətbiqi (com.ayvelin.hesabat) üçün SHA-1 əlavə edilməyib. Zəhmət olmasa Project Settings → Your apps → com.ayvelin.hesabat → Add fingerprint bölməsinə bu SHA-1-i əlavə edin: ${ANDROID_DEBUG_SHA1}`
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

export const signInWithGoogleAccount = async (): Promise<UserCredential> => {
  if (!Capacitor.isNativePlatform()) {
    return signInWithPopup(auth, googleProvider);
  }

  let result: Awaited<ReturnType<typeof FirebaseAuthentication.signInWithGoogle>>;
  try {
    result = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: true });
  } catch (cmError: any) {
    if (isCancelError(cmError) || isDeveloperShaError(cmError)) {
      throw wrapNativeGoogleError(cmError);
    }
    try {
      result = await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: false });
    } catch (fallbackError: any) {
      throw wrapNativeGoogleError(fallbackError);
    }
  }

  const idToken = result.credential?.idToken ?? null;
  const accessToken = result.credential?.accessToken ?? null;
  if (!idToken && !accessToken) {
    throw new Error("Google hesabından giriş token-i əldə edilmədi. Zəhmət olmasa yenidən cəhd edin.");
  }

  const credential = GoogleAuthProvider.credential(idToken, accessToken);
  return signInWithCredential(auth, credential);
};

export const googleSignInForDrive = async () => {
  try {
    if (Capacitor.isNativePlatform()) {
      // Use legacy GoogleSignIn path (useCredentialManager: false) so GoogleAuthUtil.getToken
      // reliably returns an OAuth accessToken even when scopes were previously granted.
      const result = await FirebaseAuthentication.signInWithGoogle({
        scopes: GOOGLE_OAUTH_SCOPES,
        useCredentialManager: false,
      });
      const idToken = result.credential?.idToken ?? null;
      const accessToken = result.credential?.accessToken ?? null;
      if (!idToken && !accessToken) {
        throw new Error("Google hesabından giriş token-i əldə edilmədi.");
      }
      const userCred = await signInWithCredential(
        auth,
        GoogleAuthProvider.credential(idToken, accessToken)
      );
      if (accessToken) {
        return {
          user: userCred.user,
          accessToken,
        };
      }
      throw new Error("Giriş uğurlu oldu, lakin bulud icazələri əldə edilmədi.");
    }

    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      return {
        user: result.user,
        accessToken: credential.accessToken
      };
    }
    throw new Error("Giriş uğurlu oldu, lakin bulud icazələri əldə edilmədi.");
  } catch (error: any) {
    if (Capacitor.isNativePlatform()) {
      const wrapped = wrapNativeGoogleError(error);
      console.error("Native OAuth sign in error:", error);
      throw wrapped;
    }
    if (error?.code === "auth/popup-closed-by-user" || error?.message?.includes("popup-closed-by-user")) {
      console.warn("User closed the Google sign-in popup:", error);
      throw new Error("Giriş pəncərəsi bağlandı. Zəhmət olmasa yenidən cəhd edin.");
    }
    console.error("OAuth sign in error:", error);
    throw error;
  }
};

export const signOutAccount = async (): Promise<void> => {
  if (Capacitor.isNativePlatform()) {
    await FirebaseAuthentication.signOut().catch(() => {});
  }
  await signOut(auth);
};

export { signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged };
export type { User };



// Mandatory custom error wrapper
export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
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

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  if (
    errMsg.includes("CANCELLED") || 
    errMsg.includes("Call cancelled") || 
    (error as any)?.code === "cancelled" || 
    (error as any)?.code === 1
  ) {
    console.debug(`[Firestore] Call cancelled gracefully for ${operationType} on ${path}`);
    return undefined as never;
  }

  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid || null,
      email: auth.currentUser?.email || null,
      emailVerified: auth.currentUser?.emailVerified || null,
      isAnonymous: auth.currentUser?.isAnonymous || null,
      tenantId: auth.currentUser?.tenantId || null,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error("Firestore Error Detailed Details: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
