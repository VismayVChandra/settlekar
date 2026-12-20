import type { PGliteInterface, Transaction } from '@electric-sql/pglite';
import { ApiError, decodeMoney, fromDbError, namedCall, runCommand } from '@settlekar/api';
import { spendDecisionPayload, wishlistResolvePayload, type Backend, type Session } from './types';

/**
 * Local backend: a real Postgres (PGlite, WebAssembly) stored in this browser's IndexedDB, shared
 * safely across tabs through a single worker-owned instance,
 * running the SAME migrations and the SAME command layer as production. Reads run as the
 * `authenticated` role with the user's id as the JWT subject, so RLS is enforced exactly as it
 * would be on Supabase.
 */

const SESSION_KEY = 'sk-local-session';
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('settlekar-local') : null;
const changeListeners = new Set<() => void>();
const sessionListeners = new Set<(s: Session | null) => void>();

function emitChange() {
  changeListeners.forEach((f) => f());
  channel?.postMessage('change');
}
channel?.addEventListener('message', (e) => {
  if (e.data === 'change') changeListeners.forEach((f) => f());
  if (e.data === 'session') sessionCache = null;
  if (e.data === 'session') void currentSession().then((s) => sessionListeners.forEach((f) => f(s)));
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Db = PGliteInterface;
let dbPromise: Promise<Db> | null = null;

/**
 * One database for the whole browser: the worker elects a leader tab that owns it, and every tab
 * (or script) connects through PGliteWorker. Migrations run once, inside the worker.
 */
function db(): Promise<Db> {
  dbPromise ??= (async () => {
    const { PGliteWorker } = await import('@electric-sql/pglite/worker');
    return PGliteWorker.create(new Worker(new URL('./pglite-worker.ts', import.meta.url), { type: 'module' }));
  })();
  return dbPromise;
}

/** Run one statement as a Supabase role, inside a transaction so the role can't leak. */
async function as<T>(role: 'authenticated' | 'service_role', sub: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  const pg = await db();
  // The subject goes into SQL text only after a strict UUID check, so the setup is one round trip.
  if (sub !== null && !UUID.test(sub)) throw new ApiError('not_authenticated', 401);
  return pg.transaction(async (tx: Transaction) => {
    await tx.exec(`select set_config('request.jwt.claim.sub', '${sub ?? ''}', true); set local role ${role};`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

// ---------------------------------------------------------------------------------------------
// Local accounts (PBKDF2 in the browser; nothing leaves this device)
// ---------------------------------------------------------------------------------------------

const ITERATIONS = 210_000;
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

async function hashPassword(password: string, saltHex: string, iterations: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g)!.map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

/** Cached for the life of the page; cleared whenever the account changes (setSession / other tabs). */
let sessionCache: { id: string; session: Session | null } | null = null;

async function currentSession(): Promise<Session | null> {
  const id = localStorage.getItem(SESSION_KEY);
  if (!id) return null;
  if (sessionCache?.id === id) return sessionCache.session;
  const pg = await db();
  const r = (await pg.query<{ email: string; display_name: string }>(
    `select a.email, p.display_name from local_auth.accounts a join public.profiles p on p.id = a.user_id where a.user_id = $1`, [id])).rows[0];
  if (!r) {
    localStorage.removeItem(SESSION_KEY);
    return null;
  }
  const session = { userId: id, email: r.email, displayName: r.display_name };
  sessionCache = { id, session };
  return session;
}

async function setSession(userId: string | null) {
  sessionCache = null;
  if (userId) localStorage.setItem(SESSION_KEY, userId);
  else localStorage.removeItem(SESSION_KEY);
  const s = await currentSession();
  sessionListeners.forEach((f) => f(s));
  channel?.postMessage('session');
}

async function requireUser(): Promise<string> {
  const s = await currentSession();
  if (!s) throw new ApiError('not_authenticated', 401, 'Please log in again');
  return s.userId;
}

async function userExec(sql: string, params: unknown[]) {
  await userQuery(sql, params);
}

/** Run a write as the signed-in user (RLS applies), notify listeners, return rows. */
async function userQuery<T>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    const rows = await as<T>('authenticated', await requireUser(), sql, params);
    emitChange();
    return rows;
  } catch (e) {
    throw fromDbError(e);
  }
}

// ---------------------------------------------------------------------------------------------

export const localBackend: Backend = {
  kind: 'local',

  auth: {
    getSession: currentSession,
    onChange(cb) {
      sessionListeners.add(cb);
      return () => sessionListeners.delete(cb);
    },
    async signUp({ email, password, displayName }) {
      const pg = await db();
      const normalized = email.trim().toLowerCase();
      if ((await pg.query('select 1 from local_auth.accounts where email = $1', [normalized])).rows.length) {
        throw new ApiError('email_taken', 409, 'An account with this email already exists on this device');
      }
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await hashPassword(password, salt, ITERATIONS);
      const id = await pg.transaction(async (tx) => {
        const u = (await tx.query<{ id: string }>(
          `insert into auth.users (email, raw_user_meta_data) values ($1, jsonb_build_object('display_name', $2::text)) returning id`,
          [normalized, displayName])).rows[0]!.id;
        await tx.query(`insert into local_auth.accounts (user_id, email, salt, password_hash, iterations) values ($1, $2, $3, $4, $5)`,
          [u, normalized, salt, hash, ITERATIONS]);
        return u;
      });
      await setSession(id);
      return { needsConfirmation: false };
    },
    async signIn({ email, password }) {
      const pg = await db();
      const row = (await pg.query<{ user_id: string; salt: string; password_hash: string; iterations: number }>(
        'select user_id, salt, password_hash, iterations from local_auth.accounts where email = $1', [email.trim().toLowerCase()])).rows[0];
      // Always hash, even for unknown emails, so timing doesn't reveal which emails exist.
      const hash = await hashPassword(password, row?.salt ?? '00'.repeat(16), row?.iterations ?? ITERATIONS);
      if (!row || hash !== row.password_hash) throw new ApiError('invalid_login', 401, 'Invalid login credentials');
      await setSession(row.user_id);
    },
    signOut: () => setSession(null),
    async resetPassword() {
      throw new ApiError('not_available_locally', 400, 'Password reset needs email, which arrives with Supabase. Create a new local account instead.');
    },
    async updatePassword(password) {
      const id = await requireUser();
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const hash = await hashPassword(password, salt, ITERATIONS);
      await (await db()).query('update local_auth.accounts set salt = $2, password_hash = $3, iterations = $4 where user_id = $1', [id, salt, hash, ITERATIONS]);
    },
    async localAccounts() {
      const pg = await db();
      return (await pg.query<{ userId: string; email: string; displayName: string }>(
        `select a.user_id as "userId", a.email, p.display_name as "displayName"
         from local_auth.accounts a join public.profiles p on p.id = a.user_id order by a.created_at`)).rows;
    },
    // Testing convenience: switch between this device's accounts without a password.
    switchAccount: (userId) => setSession(userId),
  },

  async command(name, input) {
    const actor = await requireUser();
    const result = await runCommand(name, input, {
      actor,
      rpc: async (fn, args) => {
        const { sql, params } = namedCall(fn, args);
        return (await as<{ r: unknown }>('service_role', null, sql, params))[0]!.r;
      },
    });
    emitChange();
    return result;
  },

  async read(fn, args) {
    const { sql, params } = namedCall(fn, args as Record<string, unknown>);
    try {
      const rows = await as<{ r: unknown }>('authenticated', await requireUser(), sql, params);
      return decodeMoney(rows[0]!.r);
    } catch (e) {
      throw fromDbError(e);
    }
  },

  writes: {
    addComment: (expenseId, memberId, body) =>
      userExec('insert into public.expense_comments (expense_id, member_id, body) values ($1, $2, $3)', [expenseId, memberId, body]),
    deleteComment: (id) => userExec('delete from public.expense_comments where id = $1', [id]),
    setReaction: (expenseId, memberId, emoji, on) =>
      on
        ? userExec('insert into public.expense_reactions (expense_id, member_id, emoji) values ($1, $2, $3) on conflict do nothing', [expenseId, memberId, emoji])
        : userExec('delete from public.expense_reactions where expense_id = $1 and member_id = $2 and emoji = $3', [expenseId, memberId, emoji]),
    raiseFlag: (expenseId, memberId, reason) =>
      userExec('insert into public.expense_flags (expense_id, raised_by, reason) values ($1, $2, $3)', [expenseId, memberId, reason]),
    markNotificationsRead: () =>
      userExec(`update public.notifications set read_at = now() where read_at is null and user_id = (select auth.uid())`, []),
    async updateProfile(v) {
      const sets: string[] = [];
      const params: unknown[] = [];
      if (v.display_name !== undefined) sets.push(`display_name = $${params.push(v.display_name)}`);
      if (v.upi_vpa !== undefined) sets.push(`upi_vpa = $${params.push(v.upi_vpa || null)}`);
      if (!sets.length) return;
      await userExec(`update public.profiles set ${sets.join(', ')} where id = (select auth.uid())`, params);
      sessionCache = null;
      sessionListeners.forEach(async (f) => f(await currentSession()));
    },

    // Idempotent: the (user_id, client_request_id) unique index turns a double tap into a no-op.
    addPersonal: (v) =>
      userExec(
        `insert into public.personal_transactions (user_id, type, amount_minor, category_id, occurred_at, note, intent_tag, client_request_id)
         values ((select auth.uid()), $1, $2::bigint, $3, $4, $5, $6, $7) on conflict (user_id, client_request_id) do nothing`,
        [v.type, v.amount.toString(), v.categoryId ?? null, v.occurredAt, v.note ?? null, v.intentTag ?? null, v.clientRequestId],
      ),
    deletePersonal: (id) => userExec('update public.personal_transactions set deleted_at = now() where id = $1 and deleted_at is null', [id]),
    async createGoal(v) {
      const rows = await userQuery<{ id: string }>(
        `insert into public.savings_goals (user_id, name, target_minor, deadline, description)
         values ((select auth.uid()), $1, $2::bigint, $3, $4) returning id`,
        [v.name, v.target.toString(), v.deadline ?? null, v.description ?? null],
      );
      return rows[0]!.id;
    },
    async updateGoal(id, v) {
      const sets: string[] = [];
      const params: unknown[] = [id];
      if (v.name !== undefined) sets.push(`name = $${params.push(v.name)}`);
      if (v.target !== undefined) sets.push(`target_minor = $${params.push(v.target.toString())}::bigint`);
      if (v.deadline !== undefined) sets.push(`deadline = $${params.push(v.deadline)}`);
      if (v.status !== undefined) {
        sets.push(`status = $${params.push(v.status)}`);
        sets.push(`completed_at = ${v.status === 'completed' ? 'now()' : 'null'}`);
      }
      if (sets.length) await userExec(`update public.savings_goals set ${sets.join(', ')} where id = $1`, params);
    },
    contribute: (goalId, amount, clientRequestId) =>
      userExec(
        `insert into public.goal_contributions (goal_id, user_id, amount_minor, client_request_id)
         values ($1, (select auth.uid()), $2::bigint, $3) on conflict (user_id, client_request_id) do nothing`,
        [goalId, amount.toString(), clientRequestId],
      ),
    spendDecision: (v) => userExec('select public.user_spend_decision($1::jsonb)', [JSON.stringify(spendDecisionPayload(v))]),
    addWishlistItem: (v) =>
      userExec(
        `insert into public.wishlist_items (user_id, name, est_price_minor, description, cooling_off_ends_at)
         values ((select auth.uid()), $1, $2::bigint, $3, now() + make_interval(days => $4))`,
        [v.name, v.estPrice === null ? null : v.estPrice.toString(), v.description ?? null, v.coolingDays],
      ),
    async resolveWishlist(v) {
      const rows = await userQuery<{ r: string }>('select public.user_wishlist_resolve($1::jsonb) as r', [JSON.stringify(wishlistResolvePayload(v))]);
      return rows[0]!.r;
    },
    startChallenge: (v) =>
      userExec(
        `insert into public.personal_challenges (user_id, template, params, starts_on, ends_on) values ((select auth.uid()), $1, $2::jsonb, $3, $4)`,
        [v.template, JSON.stringify(v.params), v.startsOn, v.endsOn],
      ),
    abandonChallenge: (id) => userExec(`update public.personal_challenges set status = 'abandoned' where id = $1`, [id]),
  },

  onDataChange(cb) {
    changeListeners.add(cb);
    return () => changeListeners.delete(cb);
  },
};
