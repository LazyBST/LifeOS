# A local test copy

The real pages, actions and API routes, running on an in-memory copy of the newest backup in `data/backups`, for trying
things in a browser without the live database or the real sign-in.

    LIFEOS_TEST_COPY=1 npx next dev tests/browser -p 3112 -H 127.0.0.1

- It is a separate Next project. The deployed app is built from the repository root and contains nothing from this folder.
- Two modules are swapped here, and only here: the database client (`stand-ins/admin.ts`) and the sign-in check
  (`stand-ins/auth.ts`). It reads no `.env`, so it has no keys and cannot reach Supabase or Google.
- It refuses to start without `LIFEOS_TEST_COPY=1`, or on Vercel. Everything you change is gone when it stops.
