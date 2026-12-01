# JCM Group of Schools

## SMS sending setup

The Communication dashboard's **Send SMS** action is available to administrators and sends through the Netlify `send-sms` function.

Before deploying, add `SMSX_BEARER_TOKEN` as a private environment variable in the Netlify project settings. Do not put the token in browser code or commit it to the repository. The Supabase user must have the trusted `app_metadata.role` value set to `Admin`; the function checks this server-side before sending. The recipient must be entered with its international country code.