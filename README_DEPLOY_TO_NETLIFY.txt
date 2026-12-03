SPOT THE PHISH — NETLIFY MULTIPLAYER VERSION
============================================

WHAT'S INCLUDED
- Public participant page: /
- Host console: /host.html
- 10-minute overall quiz timer (server-enforced)
- 30-second server-enforced timer for each question
- Host chooses 4 to 8 questions before starting
- Every game contains a balanced mix of phishing and legitimate examples
  (even counts are split equally; odd counts differ by one)
- Question order is shuffled for each session
- Time-based scoring: correct answers earn up to 1,000 points, decreasing
  linearly with time remaining; wrong answers or timeout earn 0
- Live answers, player count and leaderboard over WebSockets
- Ten illustrated phishing/legitimate scenarios across email, SMS, login, QR
  and Teams formats. All names/domains are fictional; do not follow links in images.

IMPORTANT NETLIFY REQUIREMENT
This project uses Netlify Server for WebSockets and in-memory multiplayer state.
Netlify Server is currently in Early Access. Check that it is enabled for your
Netlify account before deploying. Netlify documents it as available on
credit-based plans and Enterprise plans with credits enabled; current plan and
instance restrictions may change during Early Access.
Official docs:
https://docs.netlify.com/build/server/get-started/
https://docs.netlify.com/build/server/real-time/
https://docs.netlify.com/build/server/limits/

The app intentionally sets the server maximum to ONE instance. This keeps the
short-lived in-memory game state shared by the host and all connected players.
It is designed for one booth game at a time, not multiple simultaneous events.
The WebSocket session is short (10 minutes) and reconnects are supported only
while the current server instance/session remains available. If the instance is
restarted, the game state is cleared; reset and start a new session.

DEPLOY USING A GITHUB REPOSITORY (RECOMMENDED)
1. Extract this ZIP.
2. Create a new private GitHub repository, for example spot-the-phish.
3. Upload the contents of this folder to the repository root (not the parent
   folder that contains this folder).
4. In Netlify, choose Add new project -> Import an existing project.
5. Connect the GitHub repository.
6. Netlify should detect netlify.toml. Confirm:
      Build command: npm run build
      Publish directory: public
7. Confirm the project is using Node.js 24 or newer. This is set in netlify.toml.
8. Before deploying, open Site configuration -> Environment variables and add:
      Key: HOST_PIN
      Value: choose a strong private PIN/passphrase (at least 12 characters)
   Make sure the variable is available to Functions/Server runtime. Do not put
   this PIN in any public HTML or JavaScript file.
9. Deploy the site. Netlify Server requires Netlify CLI 27.17.0 or later for
   local development/deploy workflows documented by Netlify.
10. Open the deployed site URL to join as a participant.
11. Open https://YOUR-SITE.netlify.app/host.html on the booth laptop, enter the
    HOST_PIN, choose 4 to 8 questions, and wait for participants to join.
12. Press Start quiz. Use Reveal answer and Next question to run the rounds.
    Each question automatically reveals when its 30-second timer expires.

LOCAL DEVELOPMENT (OPTIONAL)
1. Install Node.js 24 or later.
2. Install the current Netlify CLI (27.17.0 or later):
      npm install -g netlify-cli
3. Open a terminal in the extracted project folder and run:
      npm install
      netlify login
      netlify env:set HOST_PIN "your-private-host-passphrase"
      npm run dev
4. Open the local URL printed by Netlify CLI and /host.html.

SCORING
A correct answer receives:
    round(1,000 * milliseconds remaining / 30,000)
The server uses its own clock, not the participant's phone clock.
Examples:
    Correct in  3 seconds -> about 900 points
    Correct in 10 seconds -> about 667 points
    Correct in 15 seconds -> 500 points
    Correct in 25 seconds -> about 167 points
    Incorrect / timeout  -> 0 points

HOST WORKFLOW
1. Open /host.html and authenticate using HOST_PIN.
2. Pick 4 to 8 questions. The bank is balanced and the order is shuffled.
3. Put the QR code on the projector so participants can join at /.
4. Start when everyone is in the lobby.
5. The 10-minute overall clock and 30-second question clock start on the server.
6. Reveal early or let the 30-second timer reveal automatically.
7. Read the explanation and key takeaway, then select Next question.
8. The leaderboard appears after all selected questions or when the 10-minute
   limit expires.
9. Select Reset for next group to clear the room and scores.

NOTES
- QR code artwork is generated using a third-party QR endpoint from the public
  site URL. If that endpoint is blocked by your network, the join URL is shown
  below the QR code and can be copied.
- The app does not save participant names or scores to a database. State exists
  in the Netlify Server process memory for the active event only.
- Keep HOST_PIN private. The participant link is public, but host actions require
  the private PIN.
- If Netlify Server is not enabled for your plan/account, don't deploy this as
  a static-only site expecting multiplayer to work. A static page cannot share
  live game state by itself. Use a realtime backend (for example Supabase or
  Firebase) or run the included local Python multiplayer version instead.
