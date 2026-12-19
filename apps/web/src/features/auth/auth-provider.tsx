import type { Session } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * - loading:      checking for a stored session
 * - signed-out / signed-in: normal states
 * - preview:      no Supabase project configured yet; the shell is browsable with sample UI only
 */
export type AuthState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; session: Session; displayName: string }
  | { status: 'preview'; displayName: string };

const AuthContext = createContext<AuthState>({ status: 'loading' });

const nameOf = (s: Session) =>
  (s.user.user_metadata?.display_name as string | undefined) ?? s.user.email?.split('@')[0] ?? 'You';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(() =>
    supabase ? { status: 'loading' } : { status: 'preview', displayName: 'Vismay' },
  );

  useEffect(() => {
    if (!supabase) return;
    const toState = (s: Session | null): AuthState =>
      s ? { status: 'signed-in', session: s, displayName: nameOf(s) } : { status: 'signed-out' };
    supabase.auth.getSession().then(({ data }) => setState(toState(data.session)));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setState(toState(s)));
    return () => sub.subscription.unsubscribe();
  }, []);

  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

export async function signOut() {
  await supabase?.auth.signOut();
}
