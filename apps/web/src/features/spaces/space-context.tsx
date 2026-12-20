import type { Member, SpaceDetail } from '@settlekar/api';
import { createContext, useContext } from 'react';

export interface SpaceCtx {
  detail: SpaceDetail;
  me: Member;
  isAdmin: boolean;
  canWrite: boolean;
  memberById: Map<string, Member>;
  nameOf: (memberId: string, opts?: { you?: boolean }) => string;
}

export const SpaceContext = createContext<SpaceCtx | null>(null);

export function useSpace(): SpaceCtx {
  const ctx = useContext(SpaceContext);
  if (!ctx) throw new Error('useSpace outside a space route');
  return ctx;
}

export function buildSpaceCtx(detail: SpaceDetail): SpaceCtx | null {
  const memberById = new Map(detail.members.map((m) => [m.id, m]));
  const me = detail.me ? memberById.get(detail.me.member_id) : undefined;
  if (!me) return null;
  return {
    detail,
    me,
    isAdmin: me.status === 'active' && (me.role === 'owner' || me.role === 'admin'),
    canWrite: me.status === 'active' && detail.space.status === 'active',
    memberById,
    nameOf: (id, { you = true } = {}) => (you && id === me.id ? 'You' : memberById.get(id)?.display_name ?? 'Former member'),
  };
}
