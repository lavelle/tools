import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, chmod, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OAuth2Client } from 'google-auth-library';
import open from 'open';

const TOKEN_DIR = join(homedir(), '.config', 'goog-cli');
const TOKEN_PATH = join(TOKEN_DIR, 'token.json');
const CLIENT_PATH = join(TOKEN_DIR, 'client.json');
const SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/contacts',
];
const REDIRECT_PORT = 8434;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/callback`;

interface StoredToken {
  refresh_token: string;
  // Scopes the token was granted with. Older tokens lack this field, and are
  // treated as missing so that adding a scope to SCOPES forces re-authorization.
  scopes?: string[];
}

interface ClientCredentials {
  clientId: string;
  clientSecret: string;
}

// The OAuth client ID and secret are cached next to the refresh token, so
// that goog launched without a terminal (from a launcher or a script) can
// authenticate without the env vars. The cache is written
// whenever the env vars are present.
async function loadCachedClientCredentials(): Promise<ClientCredentials | null> {
  if (!existsSync(CLIENT_PATH)) return null;
  try {
    const creds = JSON.parse(await readFile(CLIENT_PATH, 'utf-8')) as Partial<ClientCredentials>;
    if (!creds.clientId || !creds.clientSecret) return null;
    return { clientId: creds.clientId, clientSecret: creds.clientSecret };
  } catch {
    return null;
  }
}

async function saveCachedClientCredentials(creds: ClientCredentials): Promise<void> {
  const existing = await loadCachedClientCredentials();
  if (existing?.clientId === creds.clientId && existing.clientSecret === creds.clientSecret) {
    return;
  }
  await mkdir(TOKEN_DIR, { recursive: true, mode: 0o700 });
  await writeFile(CLIENT_PATH, JSON.stringify(creds, null, 2), { encoding: 'utf-8', mode: 0o600 });
  await chmod(CLIENT_PATH, 0o600);
}

async function loadClientCredentials(): Promise<ClientCredentials> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (clientId && clientSecret) {
    await saveCachedClientCredentials({ clientId, clientSecret });
    return { clientId, clientSecret };
  }

  const cached = await loadCachedClientCredentials();
  if (cached) return cached;

  const missing: string[] = [];
  if (!clientId) missing.push('GOOGLE_CLIENT_ID');
  if (!clientSecret) missing.push('GOOGLE_CLIENT_SECRET');

  throw new Error(
    `Missing environment variables: ${missing.join(
      ', ',
    )}, and no cached credentials in ${CLIENT_PATH}\n` +
      'Create an OAuth client (type Desktop app) in Google Cloud, then run once with both set,\n' +
      'for example: GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... goog auth\n' +
      'They are cached for later runs. See the README for the full setup.',
  );
}

async function loadStoredToken(): Promise<string | null> {
  if (!existsSync(TOKEN_PATH)) return null;
  try {
    const content = await readFile(TOKEN_PATH, 'utf-8');
    const token = JSON.parse(content) as StoredToken;
    if (!SCOPES.every((scope) => token.scopes?.includes(scope))) {
      console.log('Saved token lacks the required scopes. Re-authorization required.');
      return null;
    }
    return token.refresh_token || null;
  } catch {
    return null;
  }
}

async function saveToken(refreshToken: string): Promise<void> {
  await mkdir(TOKEN_DIR, { recursive: true, mode: 0o700 });
  const token: StoredToken = { refresh_token: refreshToken, scopes: SCOPES };
  await writeFile(TOKEN_PATH, JSON.stringify(token, null, 2), 'utf-8');
  await chmod(TOKEN_PATH, 0o600);
}

async function authorizeViaLocalServer(oauth2Client: OAuth2Client): Promise<string> {
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
    redirect_uri: REDIRECT_URI,
  });

  return new Promise<string>((resolve, reject) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url!, `http://localhost:${REDIRECT_PORT}`);
        if (url.pathname !== '/callback') {
          res.writeHead(404);
          res.end();
          return;
        }

        const code = url.searchParams.get('code');
        const error = url.searchParams.get('error');

        if (error) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            '<html><body><h2>Authorization denied.</h2><p>You can close this tab.</p></body></html>',
          );
          server.close();
          reject(new Error(`Authorization denied: ${error}`));
          return;
        }

        if (!code) {
          res.writeHead(400, { 'Content-Type': 'text/html' });
          res.end('<html><body><h2>Missing authorization code.</h2></body></html>');
          server.close();
          reject(new Error('No authorization code received'));
          return;
        }

        const { tokens } = await oauth2Client.getToken({ code, redirect_uri: REDIRECT_URI });

        if (!tokens.refresh_token) {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(
            '<html><body><h2>No refresh token received.</h2><p>Try revoking access at <a href="https://myaccount.google.com/permissions">Google Account Permissions</a> and re-authorizing.</p></body></html>',
          );
          server.close();
          reject(new Error('No refresh token in response. Revoke access and try again.'));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html><body><h2>Authorized.</h2><p>You can close this tab.</p></body></html>');
        server.close();
        resolve(tokens.refresh_token);
      } catch (err) {
        server.close();
        reject(err);
      }
    });

    server.listen(REDIRECT_PORT, () => {
      console.log(`Opening browser for authorization...`);
      open(authUrl);
    });

    server.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        reject(new Error(`Port ${REDIRECT_PORT} is in use. Close whatever is using it and retry.`));
      } else {
        reject(err);
      }
    });
  });
}

export async function clearToken(): Promise<boolean> {
  if (existsSync(TOKEN_PATH)) {
    await unlink(TOKEN_PATH);
    return true;
  }
  return false;
}

export async function authenticate(): Promise<OAuth2Client> {
  const { clientId, clientSecret } = await loadClientCredentials();
  const oauth2Client = new OAuth2Client(clientId, clientSecret, REDIRECT_URI);

  let refreshToken = await loadStoredToken();

  if (!refreshToken) {
    console.log('No saved token found. Starting authorization flow...');
    refreshToken = await authorizeViaLocalServer(oauth2Client);
    await saveToken(refreshToken);
    console.log(`Token saved to ${TOKEN_PATH}`);
  }

  oauth2Client.setCredentials({ refresh_token: refreshToken });

  try {
    await oauth2Client.getAccessToken();
  } catch {
    // Token might be revoked/expired -- re-authorize
    console.log('Saved token is invalid. Re-authorizing...');
    refreshToken = await authorizeViaLocalServer(oauth2Client);
    await saveToken(refreshToken);
    oauth2Client.setCredentials({ refresh_token: refreshToken });
    await oauth2Client.getAccessToken();
  }

  return oauth2Client;
}
