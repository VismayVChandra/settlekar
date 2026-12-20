import { ApiError, decodeMoney } from '@settlekar/api';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Backend, Session } from './types';

/**
 * Supabase backend. NOT YET EXERCISED against a real project: it is written to the same
 * interface as the local backend and will be verified once a project is connected.
 *
 * - commands → Edge Function `api` (which runs @settlekar/api with the service role)
 * - reads    → supabase.rpc('api_*') as the signed-in user (RLS applies)
 * - realtime → one channel per open space; events are hints that trigger refetches
 */
export function supabaseBackend(sb: SupabaseClient): Backend {
  const toSession = (u: User | null | undefined): Session | null =>
    u ? { userId: u.id, email: u.email ?? '', displayName: (u.user_metadata?.display_name as string) ?? u.email?.split('@')[0] ?? 'You' } : null;
  const check = (error: { message: string; code?: string | undefined } | null) => {
    if (error) throw new ApiError(error.code ?? 'error', 400, error.message);
  };

  return {
    kind: 'supabase',
    auth: {
      async getSession() {
        return toSession((await sb.auth.getSession()).data.session?.user);
      },
      onChange(cb) {
        const { data } = sb.auth.onAuthStateChange((_e, s) => cb(toSession(s?.user)));
        return () => data.subscription.unsubscribe();
      },
      async signUp({ email, password, displayName }) {
        const { data, error } = await sb.auth.signUp({
          email, password, options: { data: { display_name: displayName }, emailRedirectTo: `${location.origin}/` },
        });
        check(error);
        return { needsConfirmation: !data.session };
      },
      async signIn(v) {
        check((await sb.auth.signInWithPassword(v)).error);
      },
      async signOut() {
        await sb.auth.signOut();
      },
      async resetPassword(email) {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/update-password` });
        if (error && /rate limit/i.test(error.message)) check(error); // otherwise silent: don't reveal accounts
      },
      async updatePassword(password) {
        check((await sb.auth.updateUser({ password })).error);
      },
    },

    async command(name, input) {
      const { data, error } = await sb.functions.invoke('api', { body: { command: name, input } });
      if (error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new ApiError(body?.code ?? 'internal', body?.status ?? 500, body?.message ?? error.message, body?.detail);
      }
      return (data as { result: unknown }).result;
    },

    async read(fn, args) {
      const { data, error } = await sb.rpc(fn, args as Record<string, unknown>);
      check(error);
      return decodeMoney(data);
    },

    writes: {
      async addComment(expense_id, member_id, body) {
        check((await sb.from('expense_comments').insert({ expense_id, member_id, body })).error);
      },
      async deleteComment(id) {
        check((await sb.from('expense_comments').delete().eq('id', id)).error);
      },
      async setReaction(expense_id, member_id, emoji, on) {
        const q = on
          ? sb.from('expense_reactions').upsert({ expense_id, member_id, emoji }, { ignoreDuplicates: true })
          : sb.from('expense_reactions').delete().match({ expense_id, member_id, emoji });
        check((await q).error);
      },
      async raiseFlag(expense_id, raised_by, reason) {
        check((await sb.from('expense_flags').insert({ expense_id, raised_by, reason })).error);
      },
      async markNotificationsRead() {
        check((await sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)).error);
      },
      async updateProfile(v) {
        const { data } = await sb.auth.getUser();
        if (!data.user) throw new ApiError('not_authenticated', 401);
        check((await sb.from('profiles').update(v).eq('id', data.user.id)).error);
      },
    },

    onDataChange(cb) {
      const ch = sb
        .channel('settlekar-changes')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'settlements' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, cb)
        .subscribe();
      return () => void sb.removeChannel(ch);
    },
  };
}
