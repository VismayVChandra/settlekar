import type { CommandInput, CommandName, Reads, ReadName } from '@settlekar/api';

export interface PersonalInput {
  type: 'income' | 'expense' | 'opening_balance' | 'adjustment';
  /** Positive, except adjustments which are signed. */
  amount: bigint;
  categoryId?: string | null;
  occurredAt: string;
  note?: string | null;
  intentTag?: 'necessary' | 'planned' | 'unplanned' | 'impulse' | null;
  clientRequestId: string;
}

export interface SpendDecisionInput {
  clientRequestId: string;
  amount: bigint;
  description?: string | null;
  outcome: 'spent' | 'redirected' | 'partial' | 'skipped';
  redirected?: bigint;
  goalId?: string | null;
  categoryId?: string | null;
}

/** JSON payload for user_spend_decision; money as strings. */
export const spendDecisionPayload = (v: SpendDecisionInput) => ({
  client_request_id: v.clientRequestId,
  amount_minor: v.amount.toString(),
  description: v.description ?? null,
  outcome: v.outcome,
  redirected_minor: v.redirected !== undefined ? v.redirected.toString() : null,
  goal_id: v.goalId ?? null,
  category_id: v.categoryId ?? null,
});

/** JSON payload for user_wishlist_resolve; money as strings. */
export const wishlistResolvePayload = (v: { itemId: string; action: string; amount?: bigint; categoryId?: string | null; clientRequestId: string }) => ({
  item_id: v.itemId,
  action: v.action,
  amount_minor: v.amount !== undefined ? v.amount.toString() : null,
  category_id: v.categoryId ?? null,
  client_request_id: v.clientRequestId,
});

export interface Session {
  userId: string;
  email: string;
  displayName: string;
}

/**
 * Everything the UI needs from a backend. Two implementations:
 * - local:    Postgres (PGlite) in this browser, same migrations, same command layer.
 * - supabase: the real project (Supabase Auth, Edge Function for commands, rpc for reads).
 */
export interface Backend {
  kind: 'local' | 'supabase';

  auth: {
    getSession(): Promise<Session | null>;
    onChange(cb: (s: Session | null) => void): () => void;
    signUp(v: { email: string; password: string; displayName: string }): Promise<{ needsConfirmation: boolean }>;
    signIn(v: { email: string; password: string }): Promise<void>;
    signOut(): Promise<void>;
    resetPassword(email: string): Promise<void>;
    updatePassword(password: string): Promise<void>;
    /** Local only: other accounts in this browser, to play several friends while testing. */
    localAccounts?(): Promise<{ userId: string; email: string; displayName: string }[]>;
    switchAccount?(userId: string): Promise<void>;
  };

  /** Money-affecting writes: validated and recomputed server-side. */
  command<N extends CommandName>(name: N, input: CommandInput<N>): Promise<unknown>;

  /** api_* read functions, run as the signed-in user (RLS applies). */
  read<N extends ReadName>(fn: N, args: Reads[N]['args']): Promise<Reads[N]['result']>;

  /** Small writes RLS allows directly: they never touch balances. */
  writes: {
    addComment(expenseId: string, memberId: string, body: string): Promise<void>;
    deleteComment(commentId: string): Promise<void>;
    setReaction(expenseId: string, memberId: string, emoji: string, on: boolean): Promise<void>;
    raiseFlag(expenseId: string, memberId: string, reason: string): Promise<void>;
    markNotificationsRead(): Promise<void>;
    updateProfile(v: { display_name?: string; upi_vpa?: string | null }): Promise<void>;

    // My Money and Goals: owner-only rows, so RLS allows them directly.
    addPersonal(v: PersonalInput): Promise<void>;
    deletePersonal(id: string): Promise<void>; // soft delete: deleted_at
    createGoal(v: { name: string; target: bigint; deadline?: string | null; description?: string | null }): Promise<string>;
    updateGoal(id: string, v: { name?: string; target?: bigint; deadline?: string | null; status?: 'active' | 'completed' | 'archived' }): Promise<void>;
    /** Positive adds money to the goal, negative withdraws (never below zero: the DB checks). */
    contribute(goalId: string, amount: bigint, clientRequestId: string): Promise<void>;
    /** Spend With Purpose: the decision, any goal contribution and any expense, in one transaction. */
    spendDecision(v: SpendDecisionInput): Promise<void>;

    // Phase 6
    addWishlistItem(v: { name: string; estPrice: bigint | null; coolingDays: number; description?: string | null }): Promise<void>;
    /** Buy (records an expense), turn into a goal (returns the goal id), or drop. One transaction. */
    resolveWishlist(v: { itemId: string; action: 'buy' | 'goal' | 'drop'; amount?: bigint; categoryId?: string | null; clientRequestId: string }): Promise<string>;
    startChallenge(v: { template: 'no_spend_days' | 'category_cap' | 'save_amount'; params: Record<string, unknown>; startsOn: string; endsOn: string }): Promise<void>;
    abandonChallenge(id: string): Promise<void>;
  };

  /** Fires when data may have changed (another tab, another user, realtime). Treated as a hint. */
  onDataChange(cb: () => void): () => void;
}
