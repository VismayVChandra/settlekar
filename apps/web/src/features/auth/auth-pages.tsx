import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, HardDrive, MailCheck } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { Avatar } from '@/components/ui/misc';
import { backend } from '@/lib/backend';
import { errorMessage } from '@/lib/data';
import { useAuth } from './auth-provider';

const email = z.string().trim().email('Enter a valid email address');
const password = z.string().min(8, 'Use at least 8 characters');
const isLocal = backend.kind === 'local';

/** Never reveal whether an email has an account. */
function friendly(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? '';
  if (/invalid login credentials/i.test(msg)) return 'That email and password don’t match. Check them and try again.';
  if (/email not confirmed/i.test(msg)) return 'Please confirm your email first. Check your inbox for the link.';
  if (/rate limit|too many/i.test(msg)) return 'Too many attempts. Wait a minute and try again.';
  return errorMessage(e);
}

function AuthFrame({ title, subtitle, children, footer }: { title: string; subtitle: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="size-10" />
          <span className="text-xl font-extrabold tracking-tight">SettleKar</span>
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-ink-muted">{subtitle}</p>
        {isLocal && <LocalNotice />}
        <div className="mt-6">{children}</div>
        {footer && <div className="mt-6 text-center text-sm text-ink-muted">{footer}</div>}
      </div>
    </div>
  );
}

function LocalNotice() {
  return (
    <p className="mt-4 flex gap-2 rounded-control bg-owe-soft px-3 py-2.5 text-[13px] leading-snug text-owe">
      <HardDrive className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span><strong className="font-semibold">Local mode.</strong> Accounts and data are stored only in this browser. Create a few accounts to try it as different friends.</span>
    </p>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="rounded-control bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{message}</p>;
}

function Done({ icon: Icon, title, body }: { icon: typeof MailCheck; title: string; body: string }) {
  return (
    <div className="rounded-card border border-border bg-surface p-5 text-center">
      <Icon className="mx-auto size-9 text-accent" aria-hidden />
      <h2 className="mt-3 font-bold">{title}</h2>
      <p className="mt-1 text-sm text-ink-muted">{body}</p>
    </div>
  );
}

/** After login, go back where the user was heading (e.g. an invite link). */
function useAfterAuth() {
  const location = useLocation();
  return (location.state as { from?: string } | null)?.from ?? '/';
}

// ---------------------------------------------------------------------------------------------

const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const after = useAfterAuth();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  if (auth.status === 'signed-in') return <Navigate to={after} replace />;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await backend.auth.signIn(v);
      navigate(after, { replace: true });
    } catch (e) {
      setError(friendly(e));
    }
  });

  const errs = form.formState.errors;
  return (
    <AuthFrame
      title="Welcome back"
      subtitle="Log in to see who owes what."
      footer={<>New here? <Link className="font-semibold text-accent hover:underline" to="/auth/register" state={{ from: after }}>Create an account</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email" error={errs.email?.message}>
          {(p) => <Input type="email" autoComplete="email" inputMode="email" {...p} {...form.register('email')} />}
        </Field>
        <Field label="Password" error={errs.password?.message}>
          {(p) => <Input type="password" autoComplete="current-password" {...p} {...form.register('password')} />}
        </Field>
        {!isLocal && (
          <div className="flex justify-end">
            <Link to="/auth/reset" className="text-sm font-medium text-accent hover:underline">Forgot password?</Link>
          </div>
        )}
        <Button type="submit" block size="lg" loading={form.formState.isSubmitting}>Log in</Button>
      </form>
      {isLocal && <LocalAccounts after={after} />}
    </AuthFrame>
  );
}

/** Local testing aid: one tap to become any account created on this device. */
function LocalAccounts({ after }: { after: string }) {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<{ userId: string; email: string; displayName: string }[]>([]);
  useEffect(() => {
    void backend.auth.localAccounts?.().then(setAccounts);
  }, []);
  if (!accounts.length) return null;
  return (
    <div className="mt-8">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Accounts on this device</p>
      <div className="space-y-2">
        {accounts.map((a) => (
          <button
            key={a.userId}
            onClick={async () => {
              await backend.auth.switchAccount?.(a.userId);
              navigate(after, { replace: true });
            }}
            className="flex w-full items-center gap-3 rounded-control border border-border bg-surface px-3 py-2.5 text-left hover:bg-surface-2"
          >
            <Avatar name={a.displayName} size="sm" />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{a.displayName}</span>
              <span className="block truncate text-xs text-ink-muted">{a.email}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const registerSchema = z.object({
  displayName: z.string().trim().min(1, 'What should friends call you?').max(60, 'Keep it under 60 characters'),
  email,
  password,
});

export function RegisterPage() {
  const auth = useAuth();
  const navigate = useNavigate();
  const after = useAfterAuth();
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(registerSchema), defaultValues: { displayName: '', email: '', password: '' } });
  if (auth.status === 'signed-in' && !sentTo) return <Navigate to={after} replace />;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      const { needsConfirmation } = await backend.auth.signUp(v);
      if (needsConfirmation) setSentTo(v.email);
      else navigate(after, { replace: true });
    } catch (e) {
      setError(friendly(e));
    }
  });

  const errs = form.formState.errors;
  return (
    <AuthFrame
      title="Create your account"
      subtitle="Split bills with friends and keep track of your own money."
      footer={<>Already have an account? <Link className="font-semibold text-accent hover:underline" to="/auth/login" state={{ from: after }}>Log in</Link></>}
    >
      {sentTo ? (
        <Done icon={MailCheck} title="Check your email" body={`We sent a confirmation link to ${sentTo}. Open it to finish signing up.`} />
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError message={error} />
          <Field label="Your name" hint="This is what friends see in shared spaces." error={errs.displayName?.message}>
            {(p) => <Input autoComplete="name" {...p} {...form.register('displayName')} />}
          </Field>
          <Field label="Email" error={errs.email?.message}>
            {(p) => <Input type="email" autoComplete="email" inputMode="email" {...p} {...form.register('email')} />}
          </Field>
          <Field label="Password" hint="At least 8 characters." error={errs.password?.message}>
            {(p) => <Input type="password" autoComplete="new-password" {...p} {...form.register('password')} />}
          </Field>
          <Button type="submit" block size="lg" loading={form.formState.isSubmitting}>Create account</Button>
        </form>
      )}
    </AuthFrame>
  );
}

export function ResetPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(z.object({ email })), defaultValues: { email: '' } });

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await backend.auth.resetPassword(v.email);
      setSent(true); // same response whether or not the email exists
    } catch (e) {
      setError(friendly(e));
    }
  });

  return (
    <AuthFrame
      title="Reset your password"
      subtitle="We’ll email you a link to choose a new one."
      footer={<Link className="font-semibold text-accent hover:underline" to="/auth/login">Back to log in</Link>}
    >
      {sent ? (
        <Done icon={MailCheck} title="Check your email" body="If an account exists for that address, a reset link is on its way." />
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError message={error} />
          <Field label="Email" error={form.formState.errors.email?.message}>
            {(p) => <Input type="email" autoComplete="email" inputMode="email" {...p} {...form.register('email')} />}
          </Field>
          <Button type="submit" block size="lg" loading={form.formState.isSubmitting}>Send reset link</Button>
        </form>
      )}
    </AuthFrame>
  );
}

export function UpdatePasswordPage() {
  const navigate = useNavigate();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const schema = z.object({ password, confirm: z.string() }).refine((v) => v.password === v.confirm, {
    path: ['confirm'],
    message: 'Passwords don’t match',
  });
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { password: '', confirm: '' } });

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await backend.auth.updatePassword(v.password);
      setDone(true);
      setTimeout(() => navigate('/', { replace: true }), 1200);
    } catch (e) {
      setError(friendly(e));
    }
  });

  const errs = form.formState.errors;
  return (
    <AuthFrame title="Choose a new password" subtitle="Make it one you don’t use anywhere else.">
      {done ? (
        <Done icon={CheckCircle2} title="Password updated" body="Taking you to the app…" />
      ) : (
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormError message={error} />
          <Field label="New password" hint="At least 8 characters." error={errs.password?.message}>
            {(p) => <Input type="password" autoComplete="new-password" {...p} {...form.register('password')} />}
          </Field>
          <Field label="Confirm new password" error={errs.confirm?.message}>
            {(p) => <Input type="password" autoComplete="new-password" {...p} {...form.register('confirm')} />}
          </Field>
          <Button type="submit" block size="lg" loading={form.formState.isSubmitting}>Update password</Button>
        </form>
      )}
    </AuthFrame>
  );
}
