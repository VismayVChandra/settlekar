import { zodResolver } from '@hookform/resolvers/zod';
import { Check, LogOut, Monitor, Moon, Sun, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Avatar, PageHeader } from '@/components/ui/misc';
import { FormError } from '@/features/auth/auth-pages';
import { signOut, useSession } from '@/features/auth/auth-provider';
import { backend } from '@/lib/backend';
import { cn } from '@/lib/cn';
import { errorMessage, useRead, useWrite } from '@/lib/data';
import { useTheme, type ThemePref } from '@/lib/theme';

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

const profileSchema = z.object({
  display_name: z.string().trim().min(1, 'Enter your name').max(60),
  upi_vpa: z
    .string()
    .trim()
    .refine((v) => v === '' || /^[A-Za-z0-9._-]{2,64}@[A-Za-z]{2,64}$/.test(v), 'Looks like name@bank, e.g. vismay@okaxis'),
});

export function SettingsPage() {
  const session = useSession();
  const me = useRead('api_me', {});
  const { pref, setPref } = useTheme();
  const name = me.data?.display_name ?? session.displayName;

  return (
    <>
      <PageHeader title="Settings" />
      <Card>
        <CardBody className="flex items-center gap-4">
          <Avatar name={name} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-lg font-bold">{name}</p>
            <p className="truncate text-sm text-ink-muted">{session.email}</p>
          </div>
        </CardBody>
      </Card>

      {me.data && <ProfileForm initial={{ display_name: me.data.display_name, upi_vpa: me.data.upi_vpa ?? '' }} />}

      <Card className="mt-4">
        <CardHeader title="Appearance" />
        <CardBody>
          <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1 rounded-control bg-surface-2 p-1">
            {THEMES.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                role="radio"
                aria-checked={pref === value}
                onClick={() => setPref(value)}
                className={cn(
                  'flex h-10 items-center justify-center gap-2 rounded-[10px] text-sm font-semibold transition-colors',
                  pref === value ? 'bg-surface text-ink shadow-card' : 'text-ink-muted hover:text-ink',
                )}
              >
                <Icon className="size-4" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </CardBody>
      </Card>

      {backend.kind === 'local' && <SwitchAccount current={session.userId} />}

      <Button variant="secondary" block className="mt-6" onClick={() => void signOut()}>
        <LogOut className="size-4" aria-hidden /> Log out
      </Button>
    </>
  );
}

function ProfileForm({ initial }: { initial: { display_name: string; upi_vpa: string } }) {
  const save = useWrite(backend.writes.updateProfile);
  const [saved, setSaved] = useState(false);
  const form = useForm({ resolver: zodResolver(profileSchema), defaultValues: initial });
  const errs = form.formState.errors;

  const onSubmit = form.handleSubmit(async (v) => {
    setSaved(false);
    await save.mutateAsync([{ display_name: v.display_name, upi_vpa: v.upi_vpa || null }]);
    form.reset(v);
    setSaved(true);
  });

  return (
    <Card className="mt-4">
      <CardHeader title="Profile" />
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError message={save.error ? errorMessage(save.error) : null} />
          <Field label="Your name" hint="New spaces use this name. Existing spaces keep the name you joined with." error={errs.display_name?.message}>
            {(p) => <Input autoComplete="name" {...p} {...form.register('display_name')} />}
          </Field>
          <Field label="UPI ID (optional)" hint="Friends get a “Pay via UPI” button when they owe you. We never move money." error={errs.upi_vpa?.message}>
            {(p) => <Input autoComplete="off" autoCapitalize="none" placeholder="yourname@okaxis" {...p} {...form.register('upi_vpa')} />}
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" loading={save.isPending} disabled={!form.formState.isDirty}>Save</Button>
            {saved && !form.formState.isDirty && (
              <span className="flex items-center gap-1 text-sm text-owed"><Check className="size-4" aria-hidden /> Saved</span>
            )}
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

/** Local mode only: act as another account on this device, to test with "friends". */
function SwitchAccount({ current }: { current: string }) {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<{ userId: string; email: string; displayName: string }[]>([]);
  useEffect(() => {
    void backend.auth.localAccounts?.().then(setAccounts);
  }, []);
  return (
    <Card className="mt-4">
      <CardHeader title="Test as a friend" />
      <CardBody className="space-y-2">
        <p className="text-sm text-ink-muted">Local mode keeps several accounts in this browser. Switch to see the app as each friend.</p>
        {accounts.filter((a) => a.userId !== current).map((a) => (
          <button
            key={a.userId}
            onClick={async () => {
              await backend.auth.switchAccount?.(a.userId);
              navigate('/');
            }}
            className="flex w-full items-center gap-3 rounded-control border border-border px-3 py-2.5 text-left hover:bg-surface-2"
          >
            <Avatar name={a.displayName} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{a.displayName}</span>
              <span className="block truncate text-xs text-ink-muted">{a.email}</span>
            </span>
            <span className="text-xs font-semibold text-accent">Switch</span>
          </button>
        ))}
        <Button
          variant="soft"
          block
          onClick={async () => {
            await signOut();
            navigate('/auth/register');
          }}
        >
          <UserRound className="size-4" aria-hidden /> Add another account
        </Button>
      </CardBody>
    </Card>
  );
}
