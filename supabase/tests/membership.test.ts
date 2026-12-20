import { beforeAll, describe, expect, it } from 'vitest';
import { TestDb, crid, rejects, superuser, user } from './support/db.js';

let db: TestDb;
let owner: string, friend: string, claimer: string, stranger: string;
let space: string, placeholder: string;

type Invite = { id: string; code: string; token: string; expires_at: string };

beforeAll(async () => {
  db = await TestDb.create();
  [owner, friend, claimer, stranger] = (await Promise.all(['Owner', 'Friend', 'Riya', 'Stranger'].map((n) => db.createUser(n)))) as [string, string, string, string];
  space = await db.rpc<string>('rpc_create_space', [owner, { name: 'Flat 4B', placeholders: ['Riya (no account)'] }]);
  placeholder = await db.memberId(space, 'Riya (no account)');
});

describe('invitations', () => {
  it('codes use the unambiguous alphabet and only hashes are stored', async () => {
    const inv = await db.rpc<Invite>('rpc_create_invitation', [owner, space, {}]);
    expect(inv.code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{8}$/);
    expect(inv.token).toMatch(/^[0-9a-f]{64}$/);
    const stored = await db.one<{ code_hash: string; token_hash: string }>(superuser, `select code_hash, token_hash from public.space_invitations where id = $1`, [inv.id]);
    expect(stored.code_hash).not.toContain(inv.code);
    expect(stored.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(inv.token);
  });

  it('only admins can create invitations', async () => {
    await rejects(db.rpc('rpc_create_invitation', [stranger, space, {}]), 'not_a_member');
  });

  it('join by code (any case, with or without the dash) or by link token; joining twice is a no-op', async () => {
    const inv = await db.rpc<Invite>('rpc_create_invitation', [owner, space, {}]);
    const typed = `${inv.code.slice(0, 4).toLowerCase()}-${inv.code.slice(4)}`;
    expect(await db.rpc('rpc_join_space', [friend, typed])).toBe(space);
    expect(await db.rpc('rpc_join_space', [friend, inv.token])).toBe(space);
    const rows = await db.q(superuser, `select 1 from public.space_members where space_id = $1 and user_id = $2`, [space, friend]);
    expect(rows.length).toBe(1);
    expect((await db.one<{ use_count: number }>(superuser, `select use_count from public.space_invitations where id = $1`, [inv.id])).use_count).toBe(1);
  });

  it('every bad invite gives the same error: wrong, revoked, expired, used up', async () => {
    await rejects(db.rpc('rpc_join_space', [stranger, 'ZZZZ-ZZZZ']), 'invite_invalid');

    const revoked = await db.rpc<Invite>('rpc_create_invitation', [owner, space, {}]);
    await db.rpc('rpc_revoke_invitation', [owner, revoked.id]);
    await rejects(db.rpc('rpc_join_space', [stranger, revoked.code]), 'invite_invalid');

    const expired = await db.rpc<Invite>('rpc_create_invitation', [owner, space, {}]);
    await db.q(superuser, `update public.space_invitations set expires_at = now() - interval '1 minute' where id = $1`, [expired.id]);
    await rejects(db.rpc('rpc_join_space', [stranger, expired.code]), 'invite_invalid');

    const once = await db.rpc<Invite>('rpc_create_invitation', [owner, space, { max_uses: 1 }]);
    const someone = await db.createUser('Someone');
    await db.rpc('rpc_join_space', [someone, once.code]);
    await rejects(db.rpc('rpc_join_space', [stranger, once.code]), 'invite_invalid');
  });

  it('a claim invite turns the placeholder into the person, keeping their history', async () => {
    await db.rpc('rpc_create_expense', [owner, space, {
      client_request_id: crid(), title: 'Groceries', amount_minor: '30000', split_method: 'equal',
      payers: [{ member_id: await db.memberId(space, 'Owner'), paid_minor: '30000' }],
      participants: [{ member_id: await db.memberId(space, 'Owner'), share_minor: '15000' }, { member_id: placeholder, share_minor: '15000' }],
    }]);
    await rejects(db.rpc('rpc_create_invitation', [owner, space, { claim_member_id: await db.memberId(space, 'Owner') }]), 'not_a_placeholder');
    const inv = await db.rpc<Invite>('rpc_create_invitation', [owner, space, { claim_member_id: placeholder }]);
    await db.rpc('rpc_join_space', [claimer, inv.code]);
    const m = await db.one<{ user_id: string; display_name: string }>(superuser, `select user_id, display_name from public.space_members where id = $1`, [placeholder]);
    expect(m).toEqual({ user_id: claimer, display_name: 'Riya' });
    // Riya now sees she owes ₹150 from before she had an account.
    const mine = await db.one<{ r: { my_balance_minor: string }[] }>(user(claimer), `select public.api_my_spaces() as r`);
    expect(mine.r[0]!.my_balance_minor).toBe('-15000');
    // Single use: nobody else can claim it.
    await rejects(db.rpc('rpc_join_space', [stranger, inv.code]), 'invite_invalid');
  });
});

describe('leaving and removal', () => {
  it('admins remove settled members; the owner and members with balances stay', async () => {
    const mFriend = await db.memberId(space, 'Friend');
    await rejects(db.rpc('rpc_remove_member', [friend, space, await db.memberId(space, 'Owner')]), 'admin_only');
    await rejects(db.rpc('rpc_remove_member', [owner, space, placeholder]), 'balance_not_zero'); // Riya owes ₹150
    await db.rpc('rpc_remove_member', [owner, space, mFriend]);
    expect((await db.one<{ status: string }>(superuser, `select status from public.space_members where id = $1`, [mFriend])).status).toBe('removed');
  });

  it('a removed member cannot rejoin with a fresh invite', async () => {
    const inv = await db.rpc<Invite>('rpc_create_invitation', [owner, space, {}]);
    await rejects(db.rpc('rpc_join_space', [friend, inv.code]), 'invite_invalid');
  });

  it('a member who left can rejoin', async () => {
    const other = await db.rpc<string>('rpc_create_space', [owner, { name: 'Trip' }]);
    const inv = await db.rpc<Invite>('rpc_create_invitation', [owner, other, {}]);
    await db.rpc('rpc_join_space', [stranger, inv.code]);
    await db.rpc('rpc_leave_space', [stranger, other]);
    await db.rpc('rpc_join_space', [stranger, inv.code]);
    expect((await db.one<{ status: string }>(superuser, `select status from public.space_members where space_id = $1 and user_id = $2`, [other, stranger])).status).toBe('active');
  });

  it('admins can rename a space', async () => {
    await db.rpc('rpc_update_space', [owner, space, { name: 'Flat 4B (2027)' }]);
    expect((await db.one<{ name: string }>(superuser, `select name from public.spaces where id = $1`, [space])).name).toBe('Flat 4B (2027)');
  });
});

describe('read API respects RLS', () => {
  it('api_my_spaces lists only your spaces, with your balance', async () => {
    const r = await db.one<{ r: { id: string; name: string; my_balance_minor: string; my_role: string }[] }>(user(owner), `select public.api_my_spaces() as r`);
    expect(r.r.map((s) => s.name).sort()).toEqual(['Flat 4B (2027)', 'Trip']);
    expect(r.r.find((s) => s.id === space)).toMatchObject({ my_balance_minor: '15000', my_role: 'owner' });
    const none = await db.one<{ r: unknown[] }>(user(await db.createUser('Nobody')), `select public.api_my_spaces() as r`);
    expect(none.r).toEqual([]);
  });

  it('api_space and api_space_feed return nothing for outsiders', async () => {
    const outsider = await db.createUser('Outsider');
    expect((await db.one<{ r: unknown }>(user(outsider), `select public.api_space($1) as r`, [space])).r).toBeNull();
    expect((await db.one<{ r: unknown[] }>(user(outsider), `select public.api_space_feed($1) as r`, [space])).r).toEqual([]);
  });

  it('api_space shows members with balances; the feed shows expenses with their lines', async () => {
    const s = await db.one<{ r: { me: { role: string }; members: { display_name: string; balance_minor: string; is_placeholder: boolean }[] } }>(
      user(owner), `select public.api_space($1) as r`, [space]);
    expect(s.r.me.role).toBe('owner');
    expect(s.r.members.find((m) => m.display_name === 'Riya')).toMatchObject({ balance_minor: '-15000', is_placeholder: false });
    const feed = await db.one<{ r: { kind: string; title: string; payers: unknown[]; participants: unknown[] }[] }>(user(claimer), `select public.api_space_feed($1) as r`, [space]);
    expect(feed.r[0]).toMatchObject({ kind: 'expense', title: 'Groceries' });
    expect(feed.r[0]!.participants.length).toBe(2);
  });

  it('api_invitations is for admins and never returns secrets', async () => {
    const asOwner = await db.one<{ r: Record<string, unknown>[] }>(user(owner), `select public.api_invitations($1) as r`, [space]);
    expect(asOwner.r.length).toBeGreaterThan(0);
    expect(Object.keys(asOwner.r[0]!)).not.toContain('code_hash');
    const asMember = await db.one<{ r: unknown[] }>(user(claimer), `select public.api_invitations($1) as r`, [space]);
    expect(asMember.r).toEqual([]);
  });

  it('api_me and notifications', async () => {
    const me = await db.one<{ r: { display_name: string; unread_notifications: number } }>(user(owner), `select public.api_me() as r`);
    expect(me.r.display_name).toBe('Owner');
    expect(me.r.unread_notifications).toBeGreaterThan(0); // people joined
    const n = await db.one<{ r: { type: string }[] }>(user(owner), `select public.api_my_notifications() as r`);
    expect(n.r.some((x) => x.type === 'member_joined')).toBe(true);
  });

  it('anon cannot call the read API', async () => {
    await rejects(db.q({ kind: 'anon' }, `select public.api_my_spaces()`), /permission denied/);
  });
});
