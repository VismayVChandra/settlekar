import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { backend, type Session } from '@/lib/backend';

export type AuthState = { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; session: Session; displayName: string };

const AuthContext = createContext<AuthState>({ status: 'loading' });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });
  const qc = useQueryClient();
  const lastUser = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const apply = (s: Session | null) => {
      // Never show one account's cached data to another, but only clear when the user actually
      // changes: clearing on every session event wipes in-flight queries and leaves screens stuck.
      const id = s?.userId ?? null;
      if (lastUser.current !== undefined && lastUser.current !== id) qc.clear();
      lastUser.current = id;
      setState(s ? { status: 'signed-in', session: s, displayName: s.displayName } : { status: 'signed-out' });
    };
    backend.auth.getSession().then(apply, () => apply(null));
    return backend.auth.onChange(apply);
  }, [qc]);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

/** The signed-in session. Only use inside the RequireAuth guard. */
export function useSession(): Session {
  const a = useAuth();
  if (a.status !== 'signed-in') throw new Error('useSession outside a signed-in route');
  return a.session;
}

export const signOut = () => backend.auth.signOut();
