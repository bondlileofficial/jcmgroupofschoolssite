# JCM Group of Schools

## SMS sending setup

The Communication dashboard's **Send SMS** action is available to administrators and sends through the Netlify `send-sms` function.

Before deploying, add `SMSX_BEARER_TOKEN` as a private environment variable in the Netlify project settings. Do not put the token in browser code or commit it to the repository. The function checks the trusted Supabase `app_metadata.role` server-side for administrators. The `jcmprimaryschoolofficial@gmail.com` account is also temporarily allowlisted for SMS testing; remove this exception after testing. The recipient must be entered with its international country code.