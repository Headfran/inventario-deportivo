import { initializeApp, getApps, getApp } from 'firebase/app';
import { initializeAuth, browserLocalPersistence, getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  getFirestore,
} from 'firebase/firestore';
import { Platform } from 'react-native';

const firebaseConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: "inventario-deportivo-app",
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID,
};

let app;
let authInstance;
let dbInstance;

// Evitar inicialización múltiple por el Hot Reload de Expo
if (getApps().length === 0) {
  app = initializeApp(firebaseConfig);

  // App 100% Web/PWA: persistencia local del navegador. En nativo se usa
  // getAuth (la app no se compila para Android/iOS en este sprint).
  authInstance = Platform.OS === 'web'
    ? initializeAuth(app, { persistence: browserLocalPersistence })
    : getAuth(app);

  if (Platform.OS === 'web') {
    dbInstance = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager(),
      }),
    });
  } else {
    dbInstance = getFirestore(app);
  }
} else {
  // Si ya existe la app (Hot Reload), simplemente obtenemos las instancias
  app = getApp();
  const { getAuth } = require('firebase/auth');
  authInstance = getAuth(app);
  dbInstance = getFirestore(app);
}

export const auth = authInstance;
export const db = dbInstance;

export default app;
