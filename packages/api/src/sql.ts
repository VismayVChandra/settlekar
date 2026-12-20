/**
 * Build `select public.fn(p_a => $1, p_b => $2) as r` for drivers that take positional
 * parameters (PGlite, node-postgres). Function and argument names are checked against a strict
 * pattern, so nothing user-controlled is ever interpolated into SQL.
 */
const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

export function namedCall(fn: string, args: Record<string, unknown>): { sql: string; params: unknown[] } {
  if (!IDENT.test(fn)) throw new Error(`bad function name ${fn}`);
  const entries = Object.entries(args).filter(([, v]) => v !== undefined);
  const params: unknown[] = [];
  const parts = entries.map(([k, v], i) => {
    if (!IDENT.test(k)) throw new Error(`bad argument name ${k}`);
    // jsonb arguments arrive as objects; pass them as JSON text with an explicit cast.
    const isJson = v !== null && typeof v === 'object';
    params.push(isJson ? JSON.stringify(v) : v);
    return `${k} => $${i + 1}${isJson ? '::jsonb' : ''}`;
  });
  return { sql: `select public.${fn}(${parts.join(', ')}) as r`, params };
}
