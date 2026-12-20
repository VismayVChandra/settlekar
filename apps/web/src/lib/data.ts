import type { CommandInput, CommandName, Reads, ReadName } from '@settlekar/api';
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { useEffect } from 'react';
import { backend } from './backend';

/** Query a read function. Keys are [fn, args], so invalidation can target one screen or all. */
export function useRead<N extends ReadName>(
  fn: N,
  args: Reads[N]['args'],
  opts: Omit<UseQueryOptions<Reads[N]['result']>, 'queryKey' | 'queryFn'> = {},
) {
  return useQuery({ queryKey: [fn, args], queryFn: () => backend.read(fn, args), ...opts });
}

/**
 * Run a command, then refetch everything. Money screens must never show a stale balance after
 * a write, and refetching locally is cheap, so we don't try to be clever about which keys.
 */
export function useCommand<N extends CommandName>(name: N) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CommandInput<N>) => backend.command(name, input),
    onSettled: () => qc.invalidateQueries(),
  });
}

export function useWrite<A extends unknown[], R = void>(fn: (...args: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (args: A) => fn(...args), onSettled: () => qc.invalidateQueries() });
}

/** Realtime / other tabs: treat change events as a hint and refetch. */
export function useLiveRefetch() {
  const qc = useQueryClient();
  useEffect(() => backend.onDataChange(() => void qc.invalidateQueries()), [qc]);
}

/** Plain-language messages for error codes from the command layer and the database. */
const MESSAGES: Record<string, string> = {
  not_authenticated: 'Please log in again.',
  invalid_login: 'That email and password don’t match. Check them and try again.',
  email_taken: 'An account with this email already exists.',
  not_a_member: 'You’re not a member of this space any more.',
  admin_only: 'Only the space’s admins can do that.',
  not_allowed: 'Only the person who added this, someone who paid, or an admin can change it.',
  revision_conflict: 'Someone else changed this while you were editing. We’ve loaded the latest version; check it and try again.',
  expense_voided: 'This expense was deleted.',
  void_reason_required: 'Please say why you’re deleting it.',
  has_active_refunds: 'This expense has refunds. Delete those first.',
  member_not_active: 'Someone on this expense has left the space, so it can’t be changed. You can still delete it.',
  split_invalid: 'The split doesn’t add up.',
  invalid_input: 'Some details are missing or invalid.',
  balance_not_zero: 'Settle up first: the balance must be zero.',
  open_settlements: 'There are payments waiting to be confirmed. Sort those out first.',
  last_owner: 'You’re the only owner. Make someone else an owner before leaving.',
  cannot_remove_owner: 'The owner can’t be removed.',
  invite_invalid: 'That code or link doesn’t work. It may have expired or been used. Ask for a new one.',
  not_a_placeholder: 'That person already has an account.',
  not_counterparty: 'Only the other person in this payment can confirm it.',
  must_be_party: 'You can only record payments you made or received.',
  settlement_not_pending: 'This payment was already handled.',
  cannot_resolve_own: 'You recorded this payment, so another admin has to resolve it.',
  space_archived: 'This space is archived.',
  not_available_locally: 'This needs email, which works once the app is connected to Supabase.',
  forbidden: 'You don’t have permission to do that.',
};

export function errorMessage(e: unknown): string {
  const err = e as { code?: string; message?: string };
  if (err?.code === 'split_invalid' && err.message) return err.message;
  if (err?.code && MESSAGES[err.code]) return MESSAGES[err.code]!;
  return 'Something went wrong. Your changes are still here, so try again.';
}
