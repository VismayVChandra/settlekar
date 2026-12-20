import type { CreatedInvitation, Member } from '@settlekar/api';
import { Check, Copy, Crown, DoorOpen, Link2, Shield, UserMinus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, Badge } from '@/components/ui/misc';
import { Balance } from '@/components/ui/money';
import { Sheet } from '@/components/ui/sheet';
import { FormError } from '@/features/auth/auth-pages';
import { errorMessage, useCommand, useRead } from '@/lib/data';
import { useSpace } from './space-context';

export function MembersTab() {
  const { detail, me, isAdmin, canWrite } = useSpace();
  const [invite, setInvite] = useState<{ open: boolean; claim?: Member }>({ open: false });
  const [addOpen, setAddOpen] = useState(false);
  const leave = useCommand('leaveSpace');
  const navigate = useNavigate();
  const active = detail.members.filter((m) => m.status === 'active');
  const former = detail.members.filter((m) => m.status !== 'active');

  return (
    <div className="space-y-4">
      {isAdmin && canWrite && (
        <div className="grid grid-cols-2 gap-3">
          <Button variant="soft" onClick={() => setInvite({ open: true })}><Link2 className="size-4" aria-hidden /> Invite people</Button>
          <Button variant="secondary" onClick={() => setAddOpen(true)}><UserPlus className="size-4" aria-hidden /> Add by name</Button>
        </div>
      )}

      <Card>
        <CardHeader title={`Members (${active.length})`} />
        <ul className="divide-y divide-border">
          {active.map((m) => (
            <MemberRow key={m.id} m={m} isMe={m.id === me.id} canManage={isAdmin && canWrite && m.id !== me.id && m.role !== 'owner'}
              onClaimInvite={() => setInvite({ open: true, claim: m })} />
          ))}
        </ul>
      </Card>

      {former.length > 0 && (
        <Card>
          <CardHeader title="Former members" />
          <ul className="divide-y divide-border">
            {former.map((m) => <MemberRow key={m.id} m={m} isMe={m.id === me.id} canManage={false} onClaimInvite={() => {}} />)}
          </ul>
        </Card>
      )}

      {isAdmin && <ActiveInvites />}

      {me.status === 'active' && (
        <Card>
          <CardBody className="space-y-3">
            <p className="text-sm text-ink-muted">You can leave once your balance here is zero. You’ll keep read-only access to the history.</p>
            <FormError message={leave.error ? errorMessage(leave.error) : null} />
            <Button
              variant="secondary"
              loading={leave.isPending}
              onClick={async () => {
                if (!confirm(`Leave “${detail.space.name}”?`)) return;
                await leave.mutateAsync({ spaceId: detail.space.id }).then(() => navigate('/spaces'), () => {});
              }}
            >
              <DoorOpen className="size-4" aria-hidden /> Leave space
            </Button>
          </CardBody>
        </Card>
      )}

      <InviteSheet open={invite.open} claim={invite.claim} onOpenChange={(open) => setInvite({ open })} />
      <AddPlaceholderSheet open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}

function MemberRow({ m, isMe, canManage, onClaimInvite }: { m: Member; isMe: boolean; canManage: boolean; onClaimInvite: () => void }) {
  const { detail } = useSpace();
  const remove = useCommand('removeMember');
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <Avatar name={m.display_name} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 font-semibold">
          <span className="truncate">{m.display_name}{isMe && ' (you)'}</span>
          {m.role === 'owner' && <Badge tone="accent"><Crown className="size-3" aria-hidden /> Owner</Badge>}
          {m.role === 'admin' && <Badge tone="accent"><Shield className="size-3" aria-hidden /> Admin</Badge>}
          {m.is_placeholder && m.status === 'active' && <Badge>No account yet</Badge>}
          {m.status === 'left' && <Badge>Left</Badge>}
          {m.status === 'removed' && <Badge>Removed</Badge>}
        </p>
        {remove.error && <p className="mt-1 text-xs text-danger">{errorMessage(remove.error)}</p>}
      </div>
      <Balance minor={m.balance_minor} currency={detail.space.currency} size="sm" className="[&>span:first-child]:sr-only" />
      {canManage && (
        <div className="flex w-full gap-2 pl-12 sm:w-auto sm:pl-0">
          {m.is_placeholder && (
            <Button size="sm" variant="soft" onClick={onClaimInvite}>Invite to claim</Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${m.display_name}`}
            loading={remove.isPending}
            onClick={() => {
              if (confirm(`Remove ${m.display_name} from the space? Their history stays.`)) remove.mutate({ spaceId: detail.space.id, memberId: m.id });
            }}
          >
            <UserMinus className="size-4" aria-hidden />
          </Button>
        </div>
      )}
    </li>
  );
}

function ActiveInvites() {
  const { detail, memberById } = useSpace();
  const invites = useRead('api_invitations', { p_space: detail.space.id });
  const revoke = useCommand('revokeInvitation');
  if (!invites.data?.length) return null;
  return (
    <Card>
      <CardHeader title="Open invites" />
      <ul className="divide-y divide-border">
        {invites.data.map((i) => (
          <li key={i.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <Link2 className="size-4 text-ink-muted" aria-hidden />
            <span className="flex-1">
              {i.claim_member_id ? `For ${memberById.get(i.claim_member_id)?.display_name ?? 'a placeholder'}` : 'Anyone with the code'} · expires{' '}
              {new Date(i.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
              {i.max_uses ? ` · ${i.use_count}/${i.max_uses} used` : i.use_count ? ` · used ${i.use_count}×` : ''}
            </span>
            <Button size="sm" variant="ghost" loading={revoke.isPending} onClick={() => revoke.mutate({ invitationId: i.id })}>Revoke</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function InviteSheet({ open, claim, onOpenChange }: { open: boolean; claim: Member | undefined; onOpenChange: (o: boolean) => void }) {
  const { detail } = useSpace();
  const create = useCommand('createInvitation');
  const [created, setCreated] = useState<CreatedInvitation | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const close = (o: boolean) => {
    if (!o) {
      setCreated(null);
      create.reset();
    }
    onOpenChange(o);
  };
  const code = created ? `${created.code.slice(0, 4)}-${created.code.slice(4)}` : '';
  const link = created ? `${location.origin}/join/${created.token}` : '';
  const copy = async (what: 'code' | 'link') => {
    await navigator.clipboard.writeText(what === 'code' ? code : link);
    setCopied(what);
    setTimeout(() => setCopied(null), 1500);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={close}
      title={claim ? `Invite ${claim.display_name}` : 'Invite people'}
      description={claim ? 'This invite lets them take over their name and its history. It works once.' : 'Anyone with the code or link can join for the next 7 days.'}
    >
      {!created ? (
        <div className="space-y-4">
          <FormError message={create.error ? errorMessage(create.error) : null} />
          <Button
            block
            size="lg"
            loading={create.isPending}
            onClick={async () => setCreated((await create.mutateAsync({ spaceId: detail.space.id, ...(claim ? { claimMemberId: claim.id } : {}) })) as CreatedInvitation)}
          >
            Create invite
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-card bg-surface-2 p-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">Join code</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-[0.15em]">{code}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => void copy('code')}>{copied === 'code' ? <Check className="size-4" /> : <Copy className="size-4" />} Copy code</Button>
            <Button variant="secondary" onClick={() => void copy('link')}>{copied === 'link' ? <Check className="size-4" /> : <Link2 className="size-4" />} Copy link</Button>
          </div>
          <p className="text-center text-xs text-ink-muted">Shown once. You can always create a new one.</p>
        </div>
      )}
    </Sheet>
  );
}

function AddPlaceholderSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { detail } = useSpace();
  const add = useCommand('addPlaceholder');
  const [name, setName] = useState('');
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Add by name" description="For a friend without an account. They can claim this name later.">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          await add.mutateAsync({ spaceId: detail.space.id, displayName: name.trim() });
          setName('');
          onOpenChange(false);
        }}
      >
        <FormError message={add.error ? errorMessage(add.error) : null} />
        <Field label="Name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Arjun" autoFocus />}</Field>
        <Button type="submit" block loading={add.isPending} disabled={!name.trim()}>Add</Button>
      </form>
    </Sheet>
  );
}
