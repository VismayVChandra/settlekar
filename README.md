# SettleKar (working name)

A money companion for people who split life with friends: personal tracking, Shared Spaces and goals.
The final product name is still open; `SettleKar` is the working name and the code uses `@settlekar/*` packages, so a rename is a find-and-replace.

**Status: Phase 2 (design system + shell).** Phase 1 delivered the calculation engine and the database
(schema, invariants, Row Level Security, transactional write functions), all tested. Phase 2 adds the
web app: design tokens, UI primitives, navigation, auth screens, light/dark themes. Screens show empty
states until Phase 3 connects real data.

## Run the app

```powershell
npm install
npm run dev
```

Open http://localhost:5173. Without Supabase keys the app runs in **preview mode**: you can browse every
screen, but nothing is saved and login is skipped. The design-system gallery is at
http://localhost:5173/dev/ui (development only).

To sign in for real, copy `apps/web/.env.example` to `apps/web/.env.local` and fill in your project's URL
and **anon** key.

## Layout

```
apps/web/              React + Vite + Tailwind web app (installable on phones via the web manifest)
  src/styles.css       design tokens: colours, type, radii, motion, light + dark
  src/components/ui/   primitives: Button, Field, Card, Money/Balance, Avatar, Badge, Sheet, EmptyState
  src/app/             shell: sidebar (desktop), bottom bar with centre + (mobile), route guard
  src/features/        auth, module home screens, settings, dev gallery
packages/money/        pure TypeScript money maths, used by the web app AND the Edge Functions
  src/apportion.ts     largest-remainder split with seeded, fair tie-breaks
  src/split.ts         equal, exact, percent, shares, items + tax/tip/discount charges
  src/payers.ts        multiple payers
  src/refund.ts        proportional refunds
  src/balances.ts      mirror of the SQL balance view
  src/settle.ts        suggested settlements: exact (≤ 12 people) or greedy
  src/format.ts        parse user input to paise; format ₹1,00,000 exactly
  test/golden.json     human-reviewed vectors: change only after checking by hand
supabase/migrations/   schema, invariants, balance view, RLS, write functions
supabase/tests/        DB tests on in-process Postgres (PGlite), no Docker needed
```

## Rules the code enforces

- Money is `bigint` paise everywhere. Never a JS `number`, never a float.
- Balances are derived from expenses and confirmed settlements. Nothing stores a balance.
- Every expense balances (Σ paid = Σ shares = amount). Deferred constraint triggers check this at
  commit, even for rows a superuser writes by hand.
- Clients only read (through RLS). Only `service_role` (the Edge Functions) can call the `rpc_*`
  write functions, and even `service_role` cannot write money tables directly.
- History is never rewritten: edits keep revisions, deletes are voids, refunds are new rows, and the
  audit log is append-only for every role.
- A settlement only counts once the other side confirms it. Nothing is auto-confirmed.

## Running the tests

```powershell
npm install
npm test             # everything
npm run test:money   # engine only
npm run test:db      # migrations + invariants + RLS matrix
npm run typecheck
```

## Connecting a real Supabase project (not done yet)

1. Create a project at supabase.com (region: Mumbai, `ap-south-1`).
2. Install the Supabase CLI, then run `supabase init` here (it keeps the existing `supabase/migrations`),
   `supabase link --project-ref <ref>` and `supabase db push`.
3. In Auth settings, turn on email confirmation.
4. Keep the `service_role` key only in Edge Function secrets, never in the frontend.

For a full local stack (`supabase start`), you also need Docker Desktop.

## Known limitations (deliberate, for now)

- If someone has left a space, you can no longer edit an old expense that includes them (you can still
  void it). Their history stays intact.
- The join-by-invite, placeholder-claim and member-removal flows come in Phase 3. The tables and
  RLS for them already exist.
- The My Money combined view (personal + shared) comes in Phase 4.
