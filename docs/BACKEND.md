# Backend (Supabase): setup and operations

The website stays on GitHub Pages. Orders, staff sign-in and the order history live in a
free Supabase project: `wpkvymibwacqyjqmckzt`.

The website only knows the project's **URL** and **publishable key** (in `.env.production`).
Both are public by design. The data is protected by row-level security in the database.
**Never** put the `service_role` / secret key in this repository or the website.

---

## One-time setup (about 10 minutes, in the Supabase dashboard)

### 1. Create the tables, rules and functions
1. Open the project → **SQL Editor** → **New query**.
2. Paste the whole of [`supabase/migrations/001_orders_and_staff.sql`](../supabase/migrations/001_orders_and_staff.sql)
   and click **Run**. You should see "Success. No rows returned".
3. New query again: paste [`supabase/migrations/002_retention.sql`](../supabase/migrations/002_retention.sql)
   and click **Run**.
4. Optional but recommended: **Database → Extensions** → enable **pg_cron**, then run 002 once more.
   The clean-up then runs on a schedule inside the database. Without it, the daily keep-awake call runs it.

Running these again later is safe.

### 2. Lock down sign-ups
**Authentication → Sign In / Providers → Email**
- Turn **off** "Allow new users to sign up". Staff accounts are created by the owner, never by the public.
- Keep "Confirm email" **on**.

### 3. Set the website address (for password-reset emails)
**Authentication → URL Configuration**
- **Site URL:** `https://yeamin1083.github.io/simply-noore/`
- **Redirect URLs:** add
  - `https://yeamin1083.github.io/simply-noore/admin/`
  - `http://localhost:3000/admin/` (for local development)

### 4. Create the owner account
1. **Authentication → Users → Add user → Create new user**: enter the owner's email and a strong
   password, and tick **Auto Confirm User**.
2. **SQL Editor** → run (with the same email):
   ```sql
   insert into public.staff (email, role, display_name)
   values ('owner@example.com', 'owner', 'Yeamin');
   ```
3. Open `https://yeamin1083.github.io/simply-noore/admin/` and sign in.

---

## Adding or removing staff

1. **Authentication → Users → Add user** with their email and a temporary password
   (tick **Auto Confirm User**). Tell them to use **Forgot your password?** on the sign-in page to
   set their own.
2. **SQL Editor:**
   ```sql
   -- add, or change someone's role
   insert into public.staff (email, role, display_name)
   values ('person@example.com', 'staff', 'Name')
   on conflict (email) do update set role = excluded.role, active = true;

   -- remove access (keeps their name on past history)
   update public.staff set active = false where email = 'person@example.com';
   ```

| Role | Can do |
|---|---|
| **staff** | See orders, confirm, pack, ship, deliver, cancel, check bKash/Nagad payments, edit delivery details, add notes, take phone orders |
| **manager** | Everything staff can, plus refunds, returns, archiving orders and reading the audit log |
| **owner** | Everything, including managing staff |

---

## How orders work

**Fulfilment:** New → Confirmed → Packed → Shipped → Delivered.
Orders can be cancelled before shipping (a reason is required, and the customer sees it) and
returned after shipping (managers only).

**Payment** is tracked separately:
- **Cash on delivery:** *unpaid* until the order is marked delivered, which records the cash as collected.
- **bKash / Nagad:** *needs checking* until staff confirm the TrxID in the merchant app, then *paid*.
  If it can't be found, mark it *payment not found* (with a note). An order can't be confirmed until
  its payment is confirmed.
- **Refunds:** managers only, with a note.

The database enforces these rules, not just the admin screen.

**Customer tracking** (`/track-order`) needs the order number **and** the phone number used at
checkout. It shows progress, courier and tracking number, and the history, never the address
or payment details.

**Safety built in**
- Totals are recalculated in the database. Prices from the browser are checked for sane values;
  checking them against the product catalogue comes when products move to the database (phase 2).
- Pressing "Place order" twice, or retrying after a dropped connection, never creates two orders.
- At most 5 orders per phone number per hour, and limits on tracking lookups.
- Two staff editing the same order: the second sees "Someone else changed this order…" instead of
  overwriting.
- Every change is written to the audit log (who, when, old → new). The log can't be edited.

---

## Keeping the free project awake

Free projects pause after about a week without activity. The workflow
`.github/workflows/keep-supabase-awake.yml` calls the database once a day so this never happens.

- If GitHub emails that the workflow failed, open the Supabase dashboard and click **Resume project**.
  The data is kept.
- GitHub turns off scheduled workflows in repositories with no commits for 60 days. If that happens,
  re-enable it under **Actions → Keep Supabase awake → Enable workflow**.

## Data retention (staying inside the free 500 MB)

Orders are small (about 2 KB each including items and history), so 500 MB holds well over
100,000 orders. What grows is the audit log, which keeps a full copy of an order each time it
changes. A daily clean-up job keeps everything small, and keeps personal data only as long as
it's useful:

| What | After | What happens |
|---|---|---|
| Full before/after copies in the audit log | 90 days | Dropped; the who / when / what-changed summary stays |
| Audit log entries | 3 years | Deleted |
| Archived orders | 1 year | Deleted permanently, with their items and history (the deletion itself is logged) |
| Personal data on finished orders (delivered, cancelled, returned) | 2 years | Address, email, notes and payer phone removed; order number, name, district, items, totals and dates kept for the accounts |
| Spam-limit counters | 2 days | Deleted |

Open orders are never touched, however old. The removal of personal data is not copied back
into the audit log.

Owners and managers see **Database storage: X MB of 500 MB** on the admin dashboard, with when
the clean-up last ran.

To change a period (for example, keep personal data for 3 years):

```sql
update private.retention_settings set personal_data_days = 1095;
```

To run the clean-up straight away: `select private.apply_retention();`

## Backups

The free plan has limited backups. Export orders regularly: **Table Editor → orders →
Export → CSV** (and `order_items`, `order_events`). Weekly is a good habit.

## Local development

```bash
npm install
npm run dev            # uses .env.production values only in production builds
```

To use the online database locally, copy `.env.example` to `.env.local`. Without it, the site runs
in **demo mode**: orders are stored in that browser only, with the same rules.

## Tests

`supabase/tests/orders.test.mjs` runs the migrations in an in-memory Postgres (PGlite) and checks
84 rules: privacy, roles, the order and payment flows, idempotency, rate limits, the audit log and
the retention policy.

```bash
mkdir -p /tmp/sqltest && cd /tmp/sqltest && npm i @electric-sql/pglite
node /path/to/repo/supabase/tests/orders.test.mjs \
  /path/to/repo/supabase/migrations/001_orders_and_staff.sql \
  /path/to/repo/supabase/migrations/002_retention.sql
```
