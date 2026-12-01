const crypto = require('node:crypto');
const ExcelJS = require('exceljs');
const { handler: getSupabaseConfig } = require('./supabase-config');

const FILE_ID = '1UA0OdcB4uEWLHaaxRdbcCYMWBf5Fbotk';
const MAX_BYTES = 10 * 1024 * 1024;
const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
});

function number(cell, blankIsZero = false) {
  let value = cell.value;
  if (value && typeof value === 'object' && ('formula' in value || 'sharedFormula' in value)) {
    if (!Object.prototype.hasOwnProperty.call(value, 'result') || value.result === null || value.result === undefined || value.result === '') return null;
    value = value.result;
  }
  if (value === null || value === undefined || value === '') return blankIsZero ? 0 : null;
  if (typeof value === 'string') {
    value = value.trim();
    if (/^(nil|n\/a|-)$/i.test(value)) return blankIsZero ? 0 : null;
    if (!/^-?\d+(?:\.\d{1,2})?$/.test(value)) return null;
    value = Number(value);
  }
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function totals(row, chargeColumn, paymentStart, balanceColumn) {
  const chargeCell = row.getCell(chargeColumn);
  const formula = chargeCell.formula;
  const suspiciousCharge = formula && [...formula.matchAll(/\bC\$?(\d+)\b/gi)].some((match) => Number(match[1]) !== row.number);
  const charge = suspiciousCharge ? null : number(chargeCell);
  const terms = [0, 1, 2].map((offset) => number(row.getCell(paymentStart + offset), true));
  const payments = terms.includes(null) ? null : terms;
  let balance = suspiciousCharge ? null : number(row.getCell(balanceColumn));
  let balanceCalculated = false;
  if (balance === null && !suspiciousCharge && charge !== null && payments) {
    const normalizeFormula = (cell) => (cell.formula || '').toUpperCase().replace(/[\s$]/g, '');
    const rowNumber = row.number;
    const specs = {
      24: { source: 10, expected: `F${rowNumber}-(SUM(G${rowNumber}:I${rowNumber}))`, reference: `J${rowNumber}` },
      25: { source: 16, expected: `IF(L${rowNumber}="","",L${rowNumber}-SUM(M${rowNumber}:O${rowNumber}))`, reference: `P${rowNumber}` },
      26: { source: 22, expected: `IF(R${rowNumber}="","",R${rowNumber}-SUM(S${rowNumber}:U${rowNumber}))`, reference: `V${rowNumber}` },
    };
    const spec = specs[balanceColumn];
    if (spec && normalizeFormula(row.getCell(balanceColumn)) === spec.reference
        && normalizeFormula(row.getCell(spec.source)) === spec.expected) {
      balance = Math.round((charge - payments.reduce((sum, value) => sum + value, 0)) * 100) / 100;
      balanceCalculated = true;
    }
  }
  return charge === null && payments === null && balance === null ? null : {
    charge, payments, balance, ...(balanceCalculated ? { balanceCalculated: true } : {}),
  };
}

async function parseWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet('2026 Fees');
  if (!sheet) throw new Error('The workbook has no "2026 Fees" tab.');
  const expected = { 1: 'SURNAME', 2: 'FORENAMES', 4: 'GRADE', 6: 'Fees: Suppose To Pay', 7: 'Fees: Term 1', 13: 'French: Term 1', 19: 'Swimming: Term 1', 24: 'Total Fees Owing', 25: 'Total French Owing', 26: 'Total Swimming Owing' };
  for (const [column, heading] of Object.entries(expected)) {
    if (sheet.getRow(1).getCell(Number(column)).text.trim().toLowerCase() !== heading.toLowerCase()) {
      throw new Error(`The workbook layout has changed near column ${column}; check its headers before syncing.`);
    }
  }
  if (sheet.rowCount > 10000) throw new Error('The workbook contains too many rows.');
  const rows = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const surname = row.getCell(1).text.trim();
    const forenames = row.getCell(2).text.trim();
    if (!surname && !forenames) return;
    rows.push({
      row: rowNumber,
      surname,
      forenames,
      grade: row.getCell(4).text.trim(),
      fees: totals(row, 6, 7, 24),
      french: totals(row, 12, 13, 25),
      swimming: totals(row, 18, 19, 26),
    });
  });
  if (!rows.length) throw new Error('The workbook does not contain any learner rows.');
  return rows;
}

async function googleToken(credentials) {
  if (!credentials || credentials.type !== 'service_account' || typeof credentials.client_email !== 'string' || typeof credentials.private_key !== 'string') {
    throw new Error('Google service account configuration is invalid.');
  }
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  let assertion = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
    iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  })}`;
  assertion += `.${crypto.sign('RSA-SHA256', Buffer.from(assertion), credentials.private_key).toString('base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!response.ok) throw new Error(`Google authentication failed (HTTP ${response.status}).`);
  const result = await response.json();
  if (!result.access_token) throw new Error('Google did not return an access token.');
  return result.access_token;
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return respond(405, { error: 'Use POST to sync the workbook.' });
  const accessToken = (event.headers?.authorization || event.headers?.Authorization || '').match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return respond(401, { error: 'Sign in as an administrator to sync the workbook.' });
  try {
    const configResponse = await getSupabaseConfig();
    const config = JSON.parse(configResponse.body);
    if (configResponse.statusCode !== 200 || !config.url || !config.anonKey) throw new Error('Supabase authentication is not configured.');
    const userResponse = await fetch(new URL('/auth/v1/user', config.url), { headers: { apikey: config.anonKey, authorization: `Bearer ${accessToken}` } });
    if (!userResponse.ok) return respond(401, { error: 'Your sign-in session is invalid or expired.' });
    const user = await userResponse.json();
    if (user?.app_metadata?.role !== 'Admin') return respond(403, { error: 'Only administrators can sync the workbook.' });

    if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) throw new Error('Workbook access is not configured in Netlify.');
    let credentials;
    try {
      credentials = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    } catch {
      throw new Error('Google service account configuration is not valid JSON.');
    }
    const token = await googleToken(credentials);
    const response = await fetch(`https://www.googleapis.com/drive/v3/files/${FILE_ID}?alt=media`, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Could not read the workbook from Google Drive (HTTP ${response.status}).`);
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('The workbook exceeds the 10 MB limit.');
    const data = Buffer.from(await response.arrayBuffer());
    if (data.length > MAX_BYTES) throw new Error('The workbook exceeds the 10 MB limit.');
    return respond(200, { year: 2026, rows: await parseWorkbook(data) });
  } catch (error) {
    console.error('Workbook sync failed:', error.message);
    return respond(502, { error: error.message || 'Workbook sync failed.' });
  }
};

exports.parseWorkbook = parseWorkbook;
