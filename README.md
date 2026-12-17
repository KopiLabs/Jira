# Corkboard

A small issue tracker for you and your friends: projects, custom board columns, backlog, sprints, roadmap, epics and subtasks, issue links, attachments, comments, @mentions, search, burndown and velocity. A Finance page tracks team expenses: receipts, splitting, subscriptions, SGD conversion and saving tips.

## Run it on your computer

    npm install
    npm run dev

Open http://localhost:3000 and create an account.

## Use Supabase (Postgres) as the database

1. In Supabase, open **Connect** and copy the **Transaction pooler** connection string. It contains your database password.
2. Put it in a file named `.env.local` next to `package.json` (it is git-ignored, so it never gets committed):

       DATABASE_URL=postgresql://postgres.<project-ref>:<password>@<pooler-host>:6543/postgres
       INVITE_CODE=pick-a-secret-word

3. Run `npm run dev`. The tables are created on first start.

The tables go in the `public` schema with row level security on and no access for Supabase's `anon` and `authenticated` roles, so the project's publishable key cannot read them. Only this server, which logs in with the database password, can. Keep that password out of the browser and out of git.

The app talks to the database directly, so it does not use the Supabase URL or the publishable key.

## Put it online for friends

1. Use the Supabase database above (or a hosted Turso database).
2. Deploy to a Node host such as Vercel, and set `INVITE_CODE` and `DATABASE_URL` there (plus `DATABASE_AUTH_TOKEN` for Turso).
3. Send friends the address and the invite code.

On a phone, use "Add to Home Screen" to open it like an app.

Everyone with an account can see and edit every project.

## Test

    npm test

The data tests run twice, on SQLite and on a real Postgres (PGlite), so both databases stay in step.
