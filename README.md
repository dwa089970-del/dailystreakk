# DailyStreak

A responsive habit tracker built with React, Vite, Framer Motion, and Lucide React. It keeps its Neon PostgreSQL data API on the same origin as the app and uses Supabase Auth for password handling and Supabase Storage for session highlights.

## Set up accounts and data

1. Create a Neon database and a Supabase project.
2. In Supabase, open **Authentication → Users → Add user**. Create each account with that person's email and a temporary password; there is no public sign-up page.
3. In Supabase **Storage**, create a public bucket named `session-highlights`. Session photos are visible in the community feed.
4. Copy `.env.example` to `.env` for local work, or set the same values in the hosting provider:
   - `DATABASE_URL`: Neon connection string.
   - `SUPABASE_URL`: Supabase project URL.
   - `SUPABASE_ANON_KEY`: Supabase publishable/anon key.
   - `SUPABASE_SERVICE_ROLE_KEY`: Supabase secret service-role key. Keep it server-only; never add a `VITE_` prefix or commit its value.
5. Apply every Neon SQL migration in filename order. In the Neon Console, open **SQL Editor**, paste each file's contents, and run it before moving to the next file:
   - `db/migrations/001_initial.sql`
   - `db/migrations/002_challenge_duration_up_to_one_year.sql`
   - `db/migrations/002_supabase_auth_sessions_and_community.sql`
   - `db/migrations/003_groups_and_follows.sql`
   - `db/migrations/004_persisted_achievements.sql`
   - `db/migrations/005_public_challenge_catalog.sql`
   - `db/migrations/006_community_safety.sql`
   - `db/migrations/007_profiles_and_lifetime_progress.sql`
   - `db/migrations/008_community_v1.sql`
   - `db/migrations/009_login_activity.sql`
   - `db/migrations/013_focus_session_pause_resume.sql`
   - `db/migrations/014_follow_requests.sql`
   - `db/migrations/016_study_groups_room.sql`

The similarly numbered `002_*.sql` files are separate migrations; apply both in the order shown. Run each migration once per database, not as part of every deployment. Neon Auth does not provide the simple manual user-creation workflow needed here, so Supabase Auth handles login, logout, and password changes. Passwords are checked by Supabase, not by this app or Neon.

## Deploy on Vercel

1. Push the updated project files to the GitHub branch you want Vercel to deploy.
2. Sign in at **vercel.com**. Click **Add New → Project**, find `dailystreak` under your GitHub account, and click **Import**.
3. Keep the detected framework/build settings. Vercel uses `npm run build` and the `dist` output folder from `vercel.json`. The API deploys as one Vercel function, `api/[...path].js`. It dispatches routes through `server/api-router.js`; feature handlers—including auth, groups, room presence, profiles, follows, and sessions—live under `server/routes/` and do not become separate functions. Keep API entrypoints consolidated; do not add one `api/` file per feature.
4. On the project setup page, expand **Environment Variables**. Add each name and value below without quotation marks. Select **Production**, **Preview**, and **Development** for each variable:
   - `DATABASE_URL` — paste the pooled Neon connection string from Neon **Connect**. This is the Neon string you asked about.
   - `SUPABASE_URL` — paste the Supabase project's URL.
   - `SUPABASE_ANON_KEY` — paste the Supabase publishable/anon key.
   - `SUPABASE_SERVICE_ROLE_KEY` — paste the Supabase service-role/secret key. Never put this in frontend code or share it publicly.
5. Click **Deploy**. If the project was already imported, open **Settings → Environment Variables**, add the same four entries, save, then open **Deployments** and redeploy the latest deployment so it receives the new values.
6. Vercel assigns a default address ending in `.vercel.app`; use that to sign in and test. To use a domain you own, open **Settings → Domains**, enter the domain, and follow the DNS records Vercel displays. No custom domain is required.
7. Check `https://YOUR-PROJECT.vercel.app/api/health`. A configured project returns `{"ok":true}`. If it reports missing configuration, verify the environment variable names and redeploy.
8. Create accounts in Supabase under **Authentication → Users → Add user**. People sign in at the deployed site with the email and password you gave them; the app has no public sign-up form.

The Supabase Storage bucket must be named `session-highlights` and set to public so Community can display uploaded highlights. The service-role key stays in Vercel's server environment; it is not exposed to the browser.

## Run locally

```bash
npm install
cp .env.example .env
# Fill in the four values above.
```

The API uses one Vercel catch-all serverless function. Use `vercel dev` for local end-to-end testing; `npm run dev` starts only the Vite frontend and does not serve `/api` routes. Public study profiles use `/profile/:username` and remain addressable after refresh.

## Features

- Home, Challenges, Community, Leaderboard, Groups, and Profile screens
- Server-timed four-hour sessions, completion-only check-ins and rewards, and saved challenge progress
- Supabase login and password changes; account creation is handled manually in the Supabase dashboard
- Neon-backed accounts, streaks, XP, challenges, sessions, community posts, comments, likes, reports, user blocks, shared groups, and following relationships
- Supabase Storage session-photo highlights and live focus countdowns in Community and Groups
- Responsive layout, keyboard focus outlines, and reduced-motion support

Achievements are evaluated and awarded on the server, with awards persisted in Neon. The challenge browser includes shared starter challenges. The leaderboard uses account XP and completed-session XP; account progress, sessions, community content, groups, and following relationships are server-backed.
