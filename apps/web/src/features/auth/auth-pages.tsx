import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, MailCheck } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/field';
import { supabase } from '@/lib/supabase';
import { useAuth } from './auth-provider';

const email = z.string().trim().email('Enter a valid email address');
const password = z.string().min(8, 'Use at least 8 characters');

/** Map Supabase auth errors to plain language. Never reveal whether an email has an account. */
function friendly(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'That email and password don’t match. Check them and try again.';
  if (/email not confirmed/i.test(message)) return 'Please confirm your email first. Check your inbox for the link.';
  if (/rate limit|too many/i.test(message)) return 'Too many attempts. Wait a minute and try again.';
  if (/password/i.test(message)) return message;
  return 'Something went wrong on our side. Your details are still here, so try again in a moment.';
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
        <div className="mt-7">{children}</div>
        {footer && <div className="mt-6 text-center text-sm text-ink-muted">{footer}</div>}
      </div>
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-control bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
      {message}
    </p>
  );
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

/** Signed-in users (and preview mode) skip the auth screens. */
function useRedirectIfSignedIn() {
  const auth = useAuth();
  return auth.status === 'signed-in' || auth.status === 'preview';
}

// ---------------------------------------------------------------------------------------------

const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password') });

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });
  if (useRedirectIfSignedIn()) return <Navigate to="/" replace />;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    const { error } = await supabase!.auth.signInWithPassword(v);
    if (error) return setError(friendly(error.message));
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from ?? '/', { replace: true });
  });

  const errs = form.formState.errors;
  return (
    <AuthFrame
      title="Welcome back"
      subtitle="Log in to see who owes what."
      footer={<>New here? <Link className="font-semibold text-accent hover:underline" to="/auth/register">Create an account</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        <FormError message={error} />
        <Field label="Email" error={errs.email?.message}>
          {(p) => <Input type="email" autoComplete="email" inputMode="email" {...p} {...form.register('email')} />}
        </Field>
        <Field label="Password" error={errs.password?.message}>
          {(p) => <Input type="password" autoComplete="current-password" {...p} {...form.register('password')} />}
        </Field>
        <div className="flex justify-end">
          <Link to="/auth/reset" className="text-sm font-medium text-accent hover:underline">Forgot password?</Link>
        </div>
        <Button type="submit" block size="lg" loading={form.formState.isSubmitting}>Log in</Button>
      </form>
    </AuthFrame>
  );
}

const registerSchema = z.object({
  displayName: z.string().trim().min(1, 'What should friends call you?').max(60, 'Keep it under 60 characters'),
  email,
  password,
});

export function RegisterPage() {
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm({ resolver: zodResolver(registerSchema), defaultValues: { displayName: '', email: '', password: '' } });
  if (useRedirectIfSignedIn()) return <Navigate to="/" replace />;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    const { error } = await supabase!.auth.signUp({
      email: v.email,
      password: v.password,
      options: { data: { display_name: v.displayName }, emailRedirectTo: `${location.origin}/` },
    });
    if (error) return setError(friendly(error.message));
    setSentTo(v.email);
  });

  const errs = form.formState.errors;
  return (
    <AuthFrame
      title="Create your account"
      subtitle="Split bills with friends and keep track of your own money."
      footer={<>Already have an account? <Link className="font-semibold text-accent hover:underline" to="/auth/login">Log in</Link></>}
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
  if (!supabase) return <Navigate to="/" replace />; // preview mode has no auth backend

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    const { error } = await supabase!.auth.resetPasswordForEmail(v.email, { redirectTo: `${location.origin}/auth/update-password` });
    // Same response whether or not the email exists, so accounts can't be discovered.
    if (error && /rate limit|too many/i.test(error.message)) return setError(friendly(error.message));
    setSent(true);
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
  if (!supabase) return <Navigate to="/" replace />;

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    const { error } = await supabase!.auth.updateUser({ password: v.password });
    if (error) return setError(friendly(error.message));
    setDone(true);
    setTimeout(() => navigate('/', { replace: true }), 1200);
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
