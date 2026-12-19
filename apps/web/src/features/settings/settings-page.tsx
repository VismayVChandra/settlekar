import { LogOut, Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Avatar, PageHeader } from '@/components/ui/misc';
import { signOut, useAuth } from '@/features/auth/auth-provider';
import { cn } from '@/lib/cn';
import { useTheme, type ThemePref } from '@/lib/theme';

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

export function SettingsPage() {
  const auth = useAuth();
  const { pref, setPref } = useTheme();
  const name = auth.status === 'signed-in' || auth.status === 'preview' ? auth.displayName : '';
  const email = auth.status === 'signed-in' ? auth.session.user.email : 'Not signed in (preview)';

  return (
    <>
      <PageHeader title="Settings" />
      <Card>
        <CardBody className="flex items-center gap-4">
          <Avatar name={name} size="lg" />
          <div className="min-w-0">
            <p className="truncate text-lg font-bold">{name}</p>
            <p className="truncate text-sm text-ink-muted">{email}</p>
          </div>
        </CardBody>
      </Card>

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

      <Card className="mt-4">
        <CardHeader title="Profile, UPI ID and notifications" />
        <CardBody className="text-sm text-ink-muted">Editing your profile and UPI ID arrives with Shared Spaces in Phase 3.</CardBody>
      </Card>

      {auth.status === 'signed-in' && (
        <Button variant="secondary" block className="mt-6" onClick={() => void signOut()}>
          <LogOut className="size-4" aria-hidden /> Log out
        </Button>
      )}
    </>
  );
}
