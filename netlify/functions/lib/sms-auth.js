const { handler: getSupabaseConfig } = require('../supabase-config');

const SMS_TESTER_EMAIL = 'jcmprimaryschoolofficial@gmail.com';

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  },
  body: JSON.stringify(body),
});

const authorize = async (event) => {
  const token = process.env.SMSX_BEARER_TOKEN?.trim();
  if (!token) {
    return { error: respond(503, { error: 'SMS sending is not configured. Set SMSX_BEARER_TOKEN in Netlify.' }) };
  }
  const authorization = event.headers?.authorization || event.headers?.Authorization || '';
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return { error: respond(401, { error: 'Sign in to access SMS messages.' }) };

  let user;
  try {
    const configResponse = await getSupabaseConfig();
    const config = JSON.parse(configResponse.body);
    if (configResponse.statusCode !== 200 || !config.url || !config.anonKey) {
      throw new Error(config.error || 'Supabase authentication is not configured.');
    }
    const response = await fetch(new URL('/auth/v1/user', config.url), {
      headers: { apikey: config.anonKey, authorization: `Bearer ${accessToken}` },
    });
    if (response.ok) user = await response.json();
  } catch (error) {
    console.error('Could not verify the Supabase session for SMS access.', error);
    return { error: respond(503, { error: 'Could not verify your sign-in session. Try again.' }) };
  }
  if (!user || typeof user !== 'object') {
    return { error: respond(401, { error: 'Your sign-in session is invalid or expired.' }) };
  }
  const isAdmin = user.app_metadata?.role === 'Admin';
  const isSmsTester = typeof user.email === 'string'
    && user.email.trim().toLowerCase() === SMS_TESTER_EMAIL;
  if (!isAdmin && !isSmsTester) {
    return { error: respond(403, { error: 'Only administrators or the approved SMS tester can access messages.' }) };
  }
  return { token };
};

module.exports = { authorize, respond };
