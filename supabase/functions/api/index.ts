// Supabase Edge Function: the single write endpoint. POST { command, input } with the user's JWT.
//
// It authenticates the caller, then runs the SAME command layer the local backend runs
// (@settlekar/api), with the service-role key, so rpc_* functions are callable only from here.
//
// STATUS: written, not yet deployed or exercised. Verify on first `supabase functions deploy api`
// (in particular that the bundler resolves the relative imports below).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { ApiError, runCommand } from '../../../packages/api/src/index.ts';

const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const allowedOrigin = Deno.env.get('APP_ORIGIN') ?? '*'; // set to the deployed web app's origin

const cors = {
  'Access-Control-Allow-Origin': allowedOrigin,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ code: 'method_not_allowed', status: 405 }, 405);

  try {
    // Who is calling? Verified from their JWT, never from the request body.
    const jwt = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!jwt) throw new ApiError('not_authenticated', 401);
    const asUser = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${jwt}` } } });
    const { data, error } = await asUser.auth.getUser(jwt);
    if (error || !data.user) throw new ApiError('not_authenticated', 401);

    const body = await req.json().catch(() => null);
    if (!body || typeof body.command !== 'string') throw new ApiError('invalid_input', 400, 'Expected { command, input }');

    // TODO(phase 8): per-user rate limits, especially on joinSpace (code guessing).
    const result = await runCommand(body.command, body.input, {
      actor: data.user.id,
      rpc: async (fn, args) => {
        const r = await admin.rpc(fn, args);
        if (r.error) throw r.error; // mapped to ApiError (PV codes) by runCommand
        return r.data;
      },
    });
    return json({ result });
  } catch (e) {
    const err = e instanceof ApiError ? e : new ApiError('internal', 500);
    if (err.status === 500) console.error(e);
    return json(err.toJSON(), err.status);
  }
});
