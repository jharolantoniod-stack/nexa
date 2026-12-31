// =========================================================
// CONFIGURACIÓN E INICIALIZACIÓN DE FIREBASE (CDN v13.5.1)
// =========================================================
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

// 👉 REEMPLAZA ESTOS VALORES CON TU OBJETO firebaseConfig DE FIREBASE CONSOLE
const firebaseConfig = {
  apiKey: "AIzaSyCIPzyvgdn9pryYZjGehjbk0P4ZsUQl6Ac",
  authDomain: "nexa-65c30.firebaseapp.com",
  projectId: "nexa-65c30",
  storageBucket: "nexa-65c30.firebasestorage.app",
  messagingSenderId: "881368676289",
  appId: "1:881368676289:web:fc6dc49a2fdf3f055fa140"
};

// Verifica si el usuario ya colocó sus credenciales reales
export function isFirebaseConfigured() {
  return (
    firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.startsWith('PEGA_AQUI') &&
    firebaseConfig.projectId &&
    !firebaseConfig.projectId.startsWith('PEGA_AQUI')
  );
}

// Inicializa la app de Firebase
export const app = initializeApp(firebaseConfig);

// Inicializa Authentication
export const auth = getAuth(app);

// Inicializa Cloud Firestore con caché persistente multi-pestaña
// (Ahorra lecturas en el Plan gratuito Spark y permite trabajar con historial extenso)
let firestoreInstance;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    })
  });
} catch (error) {
  // Respaldo para navegadores en modo incógnito estricto sin IndexedDB
  console.warn('No se pudo activar caché persistente, usando memoria:', error);
  firestoreInstance = getFirestore(app);
}

export const db = firestoreInstance;
