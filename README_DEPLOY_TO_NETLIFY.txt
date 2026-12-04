SPOT THE PHISH — NETLIFY FUNCTIONS + SUPABASE EDITION

WHY THIS VERSION
The old deploy used Netlify Server and failed because it is not enabled on the current Netlify plan. This version uses a normal Netlify Function at POST /api and Supabase Postgres for shared game state. It does not use netlify/server or @netlify/server.

FEATURES
- Host console at /host.html protected by HOST_PIN
- Players join using QR code + six-character game code
- Host chooses 4–8 questions before starting
- Balanced phishing/legitimate selection from 10 scenarios (6 phishing, 4 legitimate)
- Even counts split equally; odd counts differ by one
- Randomized question order
- 10-minute overall timer and 30-second per-question timer
- Correct answers earn round(1000 * milliseconds remaining / 30000)
- Wrong answers or timeout earn 0
- Live participant list and leaderboard
- Answer explanations and key takeaways
- Reset creates a new game code for the next group

STEP 1 — CREATE SUPABASE DATABASE
1. Create a project at https://supabase.com/.
2. Open Project -> SQL Editor -> New query.
3. Copy all of supabase/setup.sql into the SQL Editor and click Run.
4. Open Project Settings -> API Keys.
5. Copy the Project URL and a server-side Secret key (sb_secret_...). Keep this key private.
   The legacy service_role JWT key is also supported.

STEP 2 — UPDATE GITHUB
Replace repository files with this branch's contents. Confirm these paths exist:
- netlify.toml
- netlify/functions/api.mjs
- netlify/functions/question-bank.mjs
- supabase/setup.sql
- public/index.html
- public/host.html

Delete the old netlify/server/ directory and remove @netlify/server from package.json.

STEP 3 — NETLIFY ENVIRONMENT VARIABLES
In Netlify -> Project configuration -> Environment variables add:
HOST_PIN                Your private host-console password
SUPABASE_URL            https://YOUR-PROJECT-REF.supabase.co
SUPABASE_SECRET_KEY     sb_secret_...

If using the legacy key, use SUPABASE_SERVICE_ROLE_KEY instead. Set one of these two server credentials, not both. Ensure the values are available to Functions. Do not put Supabase keys in browser files or GitHub.

STEP 4 — DEPLOY
Build command: npm run build
Publish directory: public
Functions directory: netlify/functions (set in netlify.toml)
Node version: 24

Push the replacement branch or merge it into the branch Netlify deploys. The new deploy log should not mention Netlify Server or @netlify/server.

STEP 5 — RUN
1. Host opens https://YOUR-SITE.netlify.app/host.html.
2. Host enters HOST_PIN.
3. Select 4, 5, 6, 7 or 8 questions.
4. Participants scan the QR or open the join URL, then enter the six-character code and a nickname.
5. Start the quiz once participants have joined.
6. Host uses Reveal answer and Next question. A question automatically closes after 30 seconds.
7. Quiz ends when all selected questions finish or the 10-minute timer expires.
8. Reset for next group clears players and scores and generates a new game code.

SCORING
round(1,000 * milliseconds remaining / 30,000)
Correct at 3 seconds: about 900 points.
Correct at 15 seconds: 500 points.
Correct at 25 seconds: about 167 points.
Wrong or timeout: 0 points.
Timing is evaluated by the database clock, not the participant's device.

TROUBLESHOOTING
- Database not configured: check SUPABASE_URL and SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY, then redeploy.
- Invalid API key: use the Supabase server Secret key or legacy service_role key, not a publishable/anon key.
- RPC function missing: run all of supabase/setup.sql in Supabase SQL Editor again.
- HOST_PIN missing: add it in Netlify and redeploy.
- QR service blocked: copy the join URL displayed below the QR or create a QR with your approved internal tool.

SECURITY
- Supabase server key is only used by the Netlify Function.
- RLS is enabled and anon/authenticated database roles have no table access.
- Only the Netlify Function can execute the game-state RPC.
- Host-only actions require HOST_PIN.
- Scenarios are fictional training examples. Do not follow links or scan codes shown in the images.
- This is a single-room booth game. Reset between groups. Names and scores remain in the Supabase state row until reset.

REFERENCE DOCUMENTATION
Netlify Functions: https://docs.netlify.com/build/functions/
Netlify Function environment variables: https://docs.netlify.com/build/functions/environment-variables/
Supabase API keys: https://supabase.com/docs/guides/getting-started/api-keys
