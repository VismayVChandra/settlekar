import { PGlite } from '@electric-sql/pglite';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const migrationsDir = join(here, '../../migrations');

export const migrationFiles = () =>
  readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

export type Who = { kind: 'user'; id: string } | { kind: 'anon' } | { kind: 'service' } | { kind: 'superuser' };

export const user = (id: string): Who => ({ kind: 'user', id });
export const anon: Who = { kind: 'anon' };
export const service: Who = { kind: 'service' };
export const superuser: Who = { kind: 'superuser' };

/** A typed Postgres error raised by private.fail(): `code` is PV400/403/404/409, `message` the machine code. */
export interface DbError extends Error {
  code?: string;
  detail?: string;
}

export class TestDb {
  private constructor(readonly pg: PGlite) {}

  static async create(): Promise<TestDb> {
    const pg = new PGlite();
    await pg.exec(readFileSync(join(here, '../../local/supabase-stub.sql'), 'utf8'));
    for (const f of migrationFiles()) {
      try {
        await pg.exec(readFileSync(join(migrationsDir, f), 'utf8'));
      } catch (e) {
        throw new Error(`migration ${f} failed: ${(e as Error).message}`);
      }
    }
    return new TestDb(pg);
  }

  /** Run one statement as someone. Each call is its own transaction (deferred triggers fire at its end). */
  async q<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
    await this.pg.exec('reset role');
    await this.pg.query(`select set_config('request.jwt.claim.sub', $1, false)`, [who.kind === 'user' ? who.id : '']);
    if (who.kind !== 'superuser') {
      const role = who.kind === 'user' ? 'authenticated' : who.kind === 'anon' ? 'anon' : 'service_role';
      await this.pg.exec(`set role ${role}`);
    }
    try {
      return (await this.pg.query<T>(sql, params)).rows;
    } finally {
      await this.pg.exec('reset role');
    }
  }

  /** Run several statements in one explicit transaction as superuser. */
  async tx(sql: string): Promise<void> {
    await this.pg.exec('reset role');
    try {
      await this.pg.exec(`begin; ${sql}; commit;`);
    } catch (e) {
      await this.pg.exec('rollback').catch(() => {});
      throw e;
    }
  }

  async one<T = Record<string, unknown>>(who: Who, sql: string, params: unknown[] = []): Promise<T> {
    const rows = await this.q<T>(who, sql, params);
    if (rows.length !== 1) throw new Error(`expected 1 row, got ${rows.length}`);
    return rows[0]!;
  }

  // -------- fixtures --------

  async createUser(name: string): Promise<string> {
    const email = `${name.toLowerCase().replace(/[^a-z0-9]/g, '')}@example.test`;
    const r = await this.one<{ id: string }>(
      superuser,
      `insert into auth.users (email, raw_user_meta_data) values ($1, jsonb_build_object('display_name', $2::text)) returning id`,
      [email, name],
    );
    return r.id;
  }

  /** Call a write function the way an Edge Function would: as service_role. */
  async rpc<T = unknown>(fn: string, args: unknown[]): Promise<T> {
    const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
    const r = await this.one<{ r: T }>(service, `select public.${fn}(${placeholders}) as r`, args);
    return r.r;
  }

  async memberId(space: string, displayName: string): Promise<string> {
    const r = await this.one<{ id: string }>(
      superuser,
      `select id from public.space_members where space_id = $1 and display_name = $2`,
      [space, displayName],
    );
    return r.id;
  }

  /** Balances by display name, as derived by the member_balances view. */
  async balances(space: string): Promise<Record<string, bigint>> {
    const rows = await this.q<{ display_name: string; balance_minor: string | number | bigint }>(
      superuser,
      `select m.display_name, b.balance_minor from public.member_balances b
       join public.space_members m on m.id = b.member_id where b.space_id = $1`,
      [space],
    );
    return Object.fromEntries(rows.map((r) => [r.display_name, BigInt(r.balance_minor)]));
  }
}

/** Expect a promise to fail with a given private.fail() message code (or matching pattern). */
export async function rejects(p: Promise<unknown>, message: string | RegExp): Promise<DbError> {
  try {
    await p;
  } catch (e) {
    const err = e as DbError;
    const matches = typeof message === 'string' ? err.message === message : message.test(err.message);
    if (!matches) throw new Error(`expected error "${String(message)}", got "${err.message}"`);
    return err;
  }
  throw new Error(`expected error "${String(message)}", but it succeeded`);
}

export const crid = () => crypto.randomUUID();
