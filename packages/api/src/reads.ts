/**
 * Typed read models for the api_* SQL functions. Each backend executes the function as the
 * signed-in user (so RLS applies) and passes the JSON through `decodeMoney`.
 */

/** Turn every `*_minor` string field into a bigint, recursively. */
export function decodeMoney<T>(value: unknown): T {
  if (Array.isArray(value)) return value.map((v) => decodeMoney(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = k.endsWith('_minor') && typeof v === 'string' && /^-?\d+$/.test(v) ? BigInt(v) : decodeMoney(v);
    }
    return out as T;
  }
  return value as T;
}

export type SpaceType = 'friends' | 'trip' | 'outing' | 'hostel' | 'project' | 'custom';
export type Role = 'owner' | 'admin' | 'member';
export type MemberStatus = 'active' | 'left' | 'removed';

export interface SpaceSummary {
  id: string;
  type: SpaceType;
  name: string;
  status: 'active' | 'archived';
  currency: string;
  my_member_id: string;
  my_status: MemberStatus;
  my_role: Role;
  my_balance_minor: bigint;
  member_count: number;
  last_activity_at: string;
}

export interface Member {
  id: string;
  display_name: string;
  user_id: string | null;
  role: Role;
  status: MemberStatus;
  is_placeholder: boolean;
  joined_at: string;
  upi_vpa: string | null;
  balance_minor: bigint;
}

export interface SpaceDetail {
  space: { id: string; type: SpaceType; name: string; description: string | null; status: string; currency: string; created_at: string };
  trip: { destination: string | null; start_date: string | null; end_date: string | null; budget_minor: bigint | null } | null;
  me: { member_id: string; role: Role; status: MemberStatus } | null;
  members: Member[];
}

export interface Line {
  member_id: string;
  amount_minor: bigint;
  split_input?: string | null;
}

export interface ExpenseCard {
  kind: 'expense';
  id: string;
  expense_kind: 'expense' | 'refund';
  refund_of: string | null;
  title: string;
  category: string;
  amount_minor: bigint;
  currency: string;
  split_method: 'equal' | 'exact' | 'percent' | 'shares' | 'items';
  occurred_at: string;
  created_at: string;
  status: 'active' | 'voided';
  void_reason: string | null;
  revision: number;
  created_by: string | null;
  payment_method: string | null;
  description: string | null;
  payers: Line[];
  participants: Line[];
  comment_count: number;
  open_flag_count: number;
}

export type SettlementStatus = 'pending' | 'confirmed' | 'disputed' | 'cancelled';

export interface SettlementCard {
  kind: 'settlement';
  id: string;
  from_member: string;
  to_member: string;
  amount_minor: bigint;
  currency: string;
  status: SettlementStatus;
  method: string | null;
  note: string | null;
  occurred_at: string;
  initiated_by: string;
  confirmed_at: string | null;
}

export type FeedItem = ExpenseCard | SettlementCard;

export interface ExpenseDetail extends ExpenseCard {
  space_id: string;
  client_request_id: string;
  items: { id: string; name: string; amount_minor: bigint; position: number; assignees: { member_id: string; weight: number }[] }[];
  charges: { id: string; kind: 'tax' | 'tip' | 'service' | 'delivery' | 'discount' | 'other'; amount_minor: bigint; allocation: 'equal' | 'proportional' | 'custom' }[];
  revisions: { revision: number; reason: string | null; changed_at: string; changed_by: string | null; title: string; amount_minor: bigint; status: string }[];
  comments: { id: string; member_id: string; body: string; created_at: string }[];
  flags: { id: string; raised_by: string; reason: string; status: string; created_at: string }[];
  reactions: { member_id: string; emoji: string }[];
}

export interface Settlement extends Omit<SettlementCard, 'kind'> {
  events: { event: string; actor_member: string | null; note: string | null; at: string }[];
}

export interface Invitation {
  id: string;
  claim_member_id: string | null;
  expires_at: string;
  max_uses: number | null;
  use_count: number;
  created_at: string;
}

export interface CreatedInvitation {
  id: string;
  code: string;
  token: string;
  expires_at: string;
}

export interface Notification {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  space_id: string | null;
  space_name: string | null;
  read_at: string | null;
  created_at: string;
}

export interface Me {
  id: string;
  display_name: string;
  avatar_url: string | null;
  upi_vpa: string | null;
  default_currency: string;
  unread_notifications: number;
}

// ---- My Money & Goals ----------------------------------------------------------------------

export interface MoneySummary {
  tracked_minor: bigint;
  income_minor: bigint;
  spending_minor: bigint;
  receivable_minor: bigint;
  payable_minor: bigint;
  saved_minor: bigint;
  available_minor: bigint;
  net_position_minor: bigint;
  has_opening_balance: boolean;
  by_category: { key: string; amount_minor: bigint }[];
}

export type PersonalType = 'income' | 'expense' | 'opening_balance' | 'adjustment';
export type IntentTag = 'necessary' | 'planned' | 'unplanned' | 'impulse';

export type MoneyActivityItem =
  | { kind: 'personal'; id: string; type: PersonalType; amount_minor: bigint; category_id: string | null; category: string | null;
      category_name: string | null; note: string | null; intent_tag: IntentTag | null; occurred_at: string }
  | { kind: 'shared'; id: string; space_id: string; space_name: string; title: string; category: string; expense_kind: 'expense' | 'refund';
      paid_minor: bigint; share_minor: bigint; occurred_at: string }
  | { kind: 'settlement'; id: string; space_id: string; space_name: string; direction: 'in' | 'out'; counterparty: string | null;
      amount_minor: bigint; occurred_at: string }
  | { kind: 'goal'; id: string; goal_id: string; goal_name: string; amount_minor: bigint; source: string; occurred_at: string };

export interface PersonalCategory {
  id: string;
  name: string;
  icon: string | null;
  kind: 'income' | 'expense';
  is_default: boolean;
}

export interface Goal {
  id: string;
  name: string;
  target_minor: bigint;
  saved_minor: bigint;
  currency: string;
  deadline: string | null;
  description: string | null;
  status: 'active' | 'completed' | 'archived';
  created_at: string;
  completed_at: string | null;
}

export interface GoalDetail extends Goal {
  contributions: { id: string; amount_minor: bigint; source: string; occurred_at: string }[];
}

// ---- Phase 5 --------------------------------------------------------------------------------

export interface TripSummary {
  trip: { destination: string | null; start_date: string | null; end_date: string | null; budget_minor: bigint | null } | null;
  total_minor: bigint;
  expense_count: number;
  by_category: { key: string; amount_minor: bigint }[];
  by_day: { day: string; amount_minor: bigint }[];
  by_member: { member_id: string; paid_minor: bigint; share_minor: bigint }[];
}

export type DecisionOutcome = 'spent' | 'redirected' | 'partial' | 'skipped';

export interface SpendDecisions {
  redirected_minor: bigint;
  skipped_minor: bigint;
  count: number;
  recent: { id: string; amount_minor: bigint; description: string | null; outcome: DecisionOutcome; redirected_minor: bigint; goal_name: string | null; created_at: string }[];
}

export interface MonthlyPoint {
  month: string; // YYYY-MM
  income_minor: bigint;
  spending_minor: bigint;
}

// ---- Phase 6 --------------------------------------------------------------------------------

export interface WishlistItem {
  id: string;
  name: string;
  est_price_minor: bigint | null;
  priority: number;
  description: string | null;
  target_date: string | null;
  cooling_off_ends_at: string | null;
  status: 'waiting' | 'bought' | 'dropped' | 'moved_to_goal';
  goal_id: string | null;
  resolved_at: string | null;
  created_at: string;
  /** Cooling-off is over: time to decide. */
  ready: boolean;
}

export interface IntentRow {
  tag: IntentTag | 'untagged';
  amount_minor: bigint;
  count: number;
  previous_minor: bigint;
}

export type ChallengeTemplate = 'no_spend_days' | 'category_cap' | 'save_amount';

export interface Challenge {
  id: string;
  template: ChallengeTemplate;
  params: { target_days?: number; category?: string; cap_minor?: number; target_minor?: number };
  starts_on: string;
  ends_on: string;
  status: 'active' | 'upcoming' | 'completed' | 'failed' | 'abandoned';
  days_left: number;
  value_minor: bigint | null;
  target_minor: bigint | null;
  value_days: number | null;
  target_days: number | null;
}

/** Read function name → [argument names in order, result type]. */
export interface Reads {
  api_me: { args: Record<string, never>; result: Me | null };
  api_my_spaces: { args: Record<string, never>; result: SpaceSummary[] };
  api_space: { args: { p_space: string }; result: SpaceDetail | null };
  api_space_feed: { args: { p_space: string; p_before?: string | null; p_limit?: number }; result: FeedItem[] };
  api_expense: { args: { p_expense: string }; result: ExpenseDetail | null };
  api_space_settlements: { args: { p_space: string }; result: Settlement[] };
  api_invitations: { args: { p_space: string }; result: Invitation[] };
  api_my_notifications: { args: { p_limit?: number }; result: Notification[] };
  api_money_summary: { args: { p_from: string; p_to: string }; result: MoneySummary };
  api_money_activity: { args: { p_before?: string | null; p_limit?: number }; result: MoneyActivityItem[] };
  api_personal_categories: { args: Record<string, never>; result: PersonalCategory[] };
  api_goals: { args: Record<string, never>; result: Goal[] };
  api_goal: { args: { p_goal: string }; result: GoalDetail | null };
  api_trip_summary: { args: { p_space: string; p_tz: string }; result: TripSummary | null };
  api_spend_decisions: { args: { p_limit?: number }; result: SpendDecisions };
  api_money_monthly: { args: { p_months: number; p_tz: string }; result: MonthlyPoint[] };
  api_wishlist: { args: Record<string, never>; result: WishlistItem[] };
  api_intent_breakdown: { args: { p_from: string; p_to: string }; result: IntentRow[] };
  api_challenges: { args: { p_tz: string }; result: Challenge[] };
}
export type ReadName = keyof Reads;
