# The Ledger: budget tracker

A budget tracker built with vanilla HTML, CSS and JavaScript. There is no build step. Accounts and cloud storage run on [Supabase](https://supabase.com/).

**Open the app:** https://sadullaev217.github.io/budget-tracker/

**Try it with sample data, no account needed:** https://sadullaev217.github.io/budget-tracker/?demo

![Overview tab in dark mode: balance, income and expense tiles, spending by category and expenses by month](docs/screenshot.jpg)

## Features

- **Overview**: balance, income and expense tiles, a search box, budget alerts, and charts for category spending, monthly trends, balance over time and daily spending. The tiles can be rearranged.
- **Transactions**: income and expense entries with notes, tags, accounts, foreign currencies, filters and templates. One expense can be split across several categories.
- **Accounts**: a balance for each account, and transfers between accounts that don't count as income or spending
- **Trash**: deleted entries can be restored for 30 days
- **Budgets**: monthly limits per category, with optional carry-over of unspent money
- **Recurring entries**: weekly, every two weeks, monthly or yearly, with optional bill reminders as browser notifications
- **Daily**: a calendar with each day's entries
- **Savings goals**: targets with deadlines and a history of money added and taken out
- **Export and backup**: JSON backup and restore, CSV, Excel and a printable report
- **Account deletion**: removes the account and all its data from inside the app
- **Darkwave design**, with a dark theme by default and a light one

## Run it

Use the live site, or clone the repo and serve the folder:

```bash
py -3 -m http.server 8944
```

Use `python3` in place of `py -3` on macOS or Linux. Then open http://localhost:8944.

A clone connects to the same Supabase project as the live site. To use your own project, run this in its SQL editor, then put its URL and publishable key in `supabase.js`:

```sql
create table user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}',
  updated_at timestamptz default now()
);
alter table user_data enable row level security;
create policy "Users access own data" on user_data
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Lets signed-in users delete their own account, and no one else's.
create or replace function public.delete_my_account() returns void
language sql security definer set search_path = '' as $$
  delete from public.user_data where user_id = auth.uid();
  delete from auth.users where id = auth.uid();
$$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
```

## Data and privacy

You sign in with an email address and password. Supabase handles the sign-in and stores your ledger (transactions, goals, budgets and settings) in its database. A row-level security policy limits each account to its own row. The data is not end-to-end encrypted, so whoever runs the Supabase project can read it.

Your browser keeps an unencrypted copy in `localStorage`, and it stays there after you sign out. On a shared computer, clear the site's data when you finish.

You can delete your account on the Transactions tab. That removes your sign-in and your ledger from the database, along with the copy in that browser. Other browsers you used keep their copy until you clear the site's data there.

The page also loads files from these services, which can see your IP address: jsDelivr (the Supabase library), Google Fonts, and SheetJS (only when you export to Excel).

## Sync

Changes are saved in the browser first and then uploaded. The dot next to your email address shows whether the upload worked. Changes that could not be uploaded are kept and sent later.

After one visit with a connection, the app also opens without one if you are signed in.

If two devices change the ledger, their changes are merged:

- New entries from both devices are kept.
- If both edited the same entry, the device that syncs last wins.
- An entry edited on one device and deleted on the other is kept.

Importing a backup replaces the ledger on every device. The JSON backup on the Transactions tab is the way to keep a copy of your own.

## Project layout

- `index.html`: page shell
- `style.css`: all styles, with light and dark themes as CSS custom properties
- `lib.js`: pure helpers for money, dates, totals, imports and exports
- `sync.js`: merging and upload logic, with no direct network or storage access
- `demo.js`: sample data for the demo, which saves nothing
- `supabase.js`: Supabase project settings
- `auth.js`: sign-in, sign-up and password reset
- `app.js`: state, saving and page rendering
- `overview.js`, `transactions.js`, `calendar.js`, `goals.js`: one file per tab
- `chart.js`: SVG charts
- `sw.js`, `manifest.json`: installable app support
- `tests/`: unit tests for `lib.js` and `sync.js`, and checks on the demo data, the offline file list and the search tags

## Tests

Requires Node 18 or newer:

```bash
node --test
```

GitHub Actions runs them on every push to `main` and on pull requests.
