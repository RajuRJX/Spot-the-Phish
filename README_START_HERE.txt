SPOT THE PHISH — START HERE

This is the Netlify Functions + Supabase edition. It removes the paid Netlify Server feature that caused the previous deployment error.

1. Create a Supabase project.
2. Run supabase/setup.sql in Supabase SQL Editor.
3. Add HOST_PIN, SUPABASE_URL and SUPABASE_SECRET_KEY to Netlify Environment variables (Functions must have access).
4. Deploy this branch in Netlify. Build command: npm run build; publish: public.
5. Open /host.html, enter the host PIN and display the QR code.

Read README_DEPLOY_TO_NETLIFY.txt for the full deployment steps and troubleshooting.
