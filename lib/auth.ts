// Sesión de respaldo: login con email/clave. Firebase persiste la sesión en
// AsyncStorage (ver lib/firebase.ts), así que solo se pide al entrar por primera
// vez o después de cerrar sesión.
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from './firebase';

export function usuarioActual(): User | null {
  return auth.currentUser;
}

/** Suscribe a cambios de sesión. Devuelve la función para desuscribir. */
export function onCambioSesion(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function iniciarSesion(
  email: string,
  password: string
): Promise<void> {
  await signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function cerrarSesion(): Promise<void> {
  await signOut(auth);
}
