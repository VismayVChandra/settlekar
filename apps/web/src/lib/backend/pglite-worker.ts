/// <reference lib="webworker" />
/**
 * The local database lives here, in a worker, not in the page. PGlite's worker() elects one
 * "leader" tab to run the real database; every other tab (and anything else that connects)
 * talks to that one instance. Two PGlite instances on the same IndexedDB store overwrite each
 * other's writes, so a single owner is what keeps local mode safe with several tabs open.
 */
import { PGlite } from '@electric-sql/pglite';
import { worker } from '@electric-sql/pglite/worker';
import localAuth from '../../../../../supabase/local/local-auth.sql?raw';
import stub from '../../../../../supabase/local/supabase-stub.sql?raw';

const migrations = import.meta.glob('../../../../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

void worker({
  async init() {
    // relaxedDurability: return query results without waiting for each IndexedDB flush (the flush
    // still happens, just in the background). Without it every statement waits on storage.
    const pg = await PGlite.create('idb://settlekar-local', { relaxedDurability: true });
    const bootstrapped = (await pg.query<{ ok: boolean }>(`select to_regnamespace('auth') is not null as ok`)).rows[0]!.ok;
    if (!bootstrapped) await pg.exec(stub);
    await pg.exec(localAuth);
    const applied = new Set((await pg.query<{ name: string }>('select name from local_meta.migrations')).rows.map((r) => r.name));
    for (const [path, sql] of Object.entries(migrations).sort(([a], [b]) => a.localeCompare(b))) {
      const name = path.split('/').pop()!;
      if (applied.has(name)) continue;
      await pg.transaction(async (tx) => {
        await tx.exec(sql);
        await tx.query('insert into local_meta.migrations (name) values ($1)', [name]);
      });
    }
    return pg;
  },
});
