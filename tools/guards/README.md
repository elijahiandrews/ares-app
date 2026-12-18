# Guards

The Operating Rules for code, checked by code instead of memory (workflow `.github/workflows/guards.yml`).

| Guard | When | Fails when |
| --- | --- | --- |
| `migrations.mjs` | every PR and push | a migration name is malformed, a number is used twice, a new file's number isn't above the base branch's highest, or a migration is deleted or renamed |
| `bundles.mjs` | every PR and push | a function's committed `index.js` differs from a fresh `npm run build:functions` |
| `drift.mjs` | pushes to `foundations`, nightly 4:13 AM Central, by hand | a migration on `foundations` isn't applied live (or the reverse), a function folder isn't deployed (or the reverse), or a live function's code differs from `foundations` |
| `predeploy.mjs` | by a chat session right before a deploy or migration apply | the checkout doesn't contain the newest `foundations`, has uncommitted changes, or a named function's bundle is stale |

Known, explained exceptions live in `allow.json`, each with a reason. Add one only for something that is meant to stay that way, and remove it when it stops being true.

`drift.mjs` needs the repository secret `SUPABASE_ACCESS_TOKEN` (a Supabase personal access token). Without it the job skips with a notice. Offline, a session can feed it the Supabase MCP's lists: `node tools/guards/drift.mjs --live-migrations m.json --live-functions f.json` (the code comparison is skipped then).
