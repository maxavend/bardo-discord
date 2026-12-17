// Estado de la cuenta para toda la app: arranque, sesión, iniciar/cerrar sesión.
// Envuelve SessionManager (src/core/session.ts); cambia de instancia al alternar
// el modo demo.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { getSession, onSessionReplaced, type BardoUser } from '@/core';
import { SignInError, authErrorMessage } from '@/core/oauth';

export type SessionStatus = 'booting' | 'signed-out' | 'signing-in' | 'signed-in';
/** Mientras se inicia sesión: esperando a Discord, o ya autorizado y entrando. */
export type SignInPhase = 'waiting' | 'finishing' | null;

interface SessionContextValue {
  status: SessionStatus;
  user: BardoUser | null;
  /** Mensaje en español del último intento fallido (o null). */
  error: string | null;
  phase: SignInPhase;
  signIn: () => Promise<boolean>;
  /** «Abrir el navegador de nuevo». */
  reopenSignIn: () => void;
  cancelSignIn: () => void;
  /** Muestra un aviso en el inicio de sesión (p. ej. «Tu sesión venció…»). */
  setNotice: (message: string | null) => void;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [manager, setManager] = useState(getSession);
  const [status, setStatus] = useState<SessionStatus>('booting');
  const [user, setUser] = useState<BardoUser | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<SignInPhase>(null);

  useEffect(() => onSessionReplaced(next => {
    setStatus('booting');
    setManager(next);
  }), []);
  useEffect(() => manager.on('authorized', () => setPhase('finishing')), [manager]);

  useEffect(() => {
    let active = true;
    manager.load().then(loaded => {
      if (!active) return;
      setUser(loaded);
      setStatus(manager.signedIn && loaded ? 'signed-in' : 'signed-out');
    }).catch(() => active && setStatus('signed-out'));
    const off = manager.on('signed-out', reason => {
      setUser(null);
      setStatus('signed-out');
      if (reason === 'expired') setError(authErrorMessage('session_ended'));
    });
    return () => {
      active = false;
      off();
    };
  }, [manager]);

  const reopening = useRef(false);
  const pending = useRef<Promise<boolean> | null>(null);

  const signIn = useCallback((): Promise<boolean> => {
    if (pending.current) return pending.current;
    setError(null);
    setPhase('waiting');
    setStatus('signing-in');
    const attempt = (async () => {
      try {
        const next = await manager.signIn();
        if (!next) {
          setStatus('signed-out');
          return false;
        }
        setUser(next);
        setStatus('signed-in');
        return true;
      } catch (cause) {
        const code = cause instanceof SignInError ? cause.code : 'failed';
        // «Abrir el navegador de nuevo» cierra la hoja: no es un error.
        if (reopening.current) return false;
        // Cancelar es una decisión, no un error (DesktopSignIn.jsx).
        if (code !== 'cancelled') setError(cause instanceof SignInError ? cause.message : authErrorMessage(code));
        setStatus('signed-out');
        return false;
      } finally {
        pending.current = null;
        if (!reopening.current) setPhase(null);
      }
    })();
    pending.current = attempt;
    return attempt;
  }, [manager]);

  const reopenSignIn = useCallback(async () => {
    if (!pending.current) {
      void signIn();
      return;
    }
    reopening.current = true;
    manager.cancelSignIn();
    await pending.current.catch(() => false);
    reopening.current = false;
    void signIn();
  }, [manager, signIn]);

  const value = useMemo<SessionContextValue>(() => ({
    status,
    user,
    error,
    phase,
    signIn,
    reopenSignIn: () => void reopenSignIn(),
    cancelSignIn: () => manager.cancelSignIn(),
    setNotice: setError,
    signOut: () => manager.signOut(),
    clearError: () => setError(null),
  }), [status, user, error, phase, signIn, reopenSignIn, manager]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession() necesita <SessionProvider>.');
  return ctx;
}
