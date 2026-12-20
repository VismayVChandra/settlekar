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
}
export type ReadName = keyof Reads;
