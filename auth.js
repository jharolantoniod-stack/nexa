// =========================================================
// AUTENTICACIÓN Y VERIFICACIÓN DE USUARIOS AUTORIZADOS
// =========================================================
import {
  signInWithEmailAndPassword,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  doc,
  getDoc
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { auth, db, isFirebaseConfigured } from './firebase-config.js';

let currentUserMeta = null;
let pendingAuthMessage = '';

/**
 * Devuelve los datos del usuario actualmente autenticado y autorizado
 * para registrar auditoría (createdBy, updatedBy, voidedBy).
 */
export function getCurrentUserMeta() {
  return currentUserMeta;
}

/**
 * Verifica en Cloud Firestore que el correo exista en `authorized_users`.
 */
async function fetchAuthorizationRecord(firebaseUser) {
  if (!firebaseUser || !firebaseUser.email) return null;
  const emailLower = firebaseUser.email.trim().toLowerCase();
  const ref = doc(db, 'authorized_users', emailLower);
  const snap = await getDoc(ref);

  if (!snap.exists()) {
    return null;
  }

  const data = snap.data() || {};
  return {
    uid: firebaseUser.uid,
    email: emailLower,
    name: data.name || firebaseUser.displayName || emailLower.split('@')[0],
    role: data.role || 'usuario'
  };
}

/**
 * Traduce códigos de error de Firebase Auth a mensajes claros en español.
 */
function mapAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Correo o contraseña incorrectos.';
    case 'auth/invalid-email':
      return 'El formato del correo electrónico no es válido.';
    case 'auth/user-disabled':
      return 'Esta cuenta ha sido deshabilitada en Firebase Authentication.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo.';
    case 'auth/popup-closed-by-user':
      return 'Se cerró la ventana de inicio de sesión con Google.';
    case 'auth/unauthorized-domain':
      return 'Este dominio aún no está autorizado en Firebase Authentication (revisa Settings → Dominios autorizados).';
    case 'auth/network-request-failed':
      return 'Sin conexión a internet. Verifica tu red e inténtalo nuevamente.';
    default:
      return error?.message || 'No se pudo iniciar sesión.';
  }
}

/**
 * Inicia el observador en tiempo real de sesión.
 */
export function initAuthObserver({ onAuthorized, onUnauthorized, onConfigMissing }) {
  if (!isFirebaseConfigured()) {
    onConfigMissing?.();
    return () => {};
  }

  return onAuthStateChanged(auth, async (firebaseUser) => {
    if (!firebaseUser) {
      currentUserMeta = null;
      const msg = pendingAuthMessage;
      pendingAuthMessage = '';
      onUnauthorized?.(msg);
      return;
    }

    try {
      const authorizedProfile = await fetchAuthorizationRecord(firebaseUser);
      if (!authorizedProfile) {
        const deniedEmail = firebaseUser.email || 'sin correo';
        pendingAuthMessage = `Acceso denegado: el correo "${deniedEmail}" no está en la lista de usuarios autorizados.`;
        currentUserMeta = null;
        await signOut(auth);
        return;
      }

      currentUserMeta = authorizedProfile;
      pendingAuthMessage = '';
      onAuthorized?.(authorizedProfile);
    } catch (error) {
      console.error('Error verificando autorización:', error);
      pendingAuthMessage =
        error?.code === 'permission-denied'
          ? 'No tienes permisos en Firestore. Verifica que tu correo esté registrado en la colección "authorized_users".'
          : 'Error al validar permisos con la base de datos.';
      currentUserMeta = null;
      await signOut(auth);
    }
  });
}

/**
 * Inicio de sesión con correo y contraseña.
 */
export async function loginWithEmail(email, password) {
  if (!isFirebaseConfigured()) {
    throw new Error('Primero configura tus credenciales reales en firebase-config.js.');
  }

  try {
    pendingAuthMessage = '';
    await signInWithEmailAndPassword(auth, email.trim(), password);
  } catch (error) {
    throw new Error(mapAuthError(error));
  }
}

/**
 * Inicio de sesión con cuenta de Google.
 */
export async function loginWithGoogle() {
  if (!isFirebaseConfigured()) {
    throw new Error('Primero configura tus credenciales reales en firebase-config.js.');
  }

  try {
    pendingAuthMessage = '';
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  } catch (error) {
    throw new Error(mapAuthError(error));
  }
}

/**
 * Cierra la sesión del usuario actual.
 */
export async function logoutUser() {
  pendingAuthMessage = '';
  currentUserMeta = null;
  await signOut(auth);
}
