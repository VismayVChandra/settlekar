import { supabase } from '../supabase';
import { localBackend } from './local';
import { supabaseBackend } from './supabase';
import type { Backend } from './types';

/** Supabase when keys are configured; otherwise the local in-browser database. */
export const backend: Backend = supabase ? supabaseBackend(supabase) : localBackend;

export type { Backend, Session } from './types';
