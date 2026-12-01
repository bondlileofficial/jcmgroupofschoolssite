# JCM Group of Schools

## Communication setup

The Communication dashboard sends SMS through the Netlify `send-sms` function. It supports manually entered phone numbers and saved parent/staff groups, with up to 1,000 unique numbers per send. Sends are split into batches of 100 to keep each function request bounded. Per-recipient accepted/failed results are stored in the shared Supabase `jcm_portal_state` message log; no database schema change is needed. An “accepted” result means SMSX accepted the request; it is not a delivery receipt.

Set `SMSX_BEARER_TOKEN` privately in Netlify. Never place the token in browser code or commit it. The function checks the trusted Supabase `app_metadata.role` server-side for administrators. A temporary tester allowlist is configured for SMS testing; remove this exception after testing.

WhatsApp and email are shown as channels but cannot send until their provider integrations and private Netlify credentials are configured. Email can use saved staff addresses or a manually entered address. Parent email addresses are not currently captured in learner records.