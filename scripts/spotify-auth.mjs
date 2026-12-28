// Get a new Spotify refresh token. They expire 6 months after authorization:
// https://developer.spotify.com/blog/2026-06-18-refresh-token-expiration
//
// Usage: npm run spotify:auth
// REDIRECT_URI must be registered in the Spotify app's dashboard settings.

import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const PORT = 8888;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;
const SCOPE = 'user-read-currently-playing';

const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET } = process.env;

if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
  console.error('Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in .env.');
  process.exit(1);
}

const state = randomBytes(16).toString('hex');
const authorizeUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams(
  {
    response_type: 'code',
    client_id: SPOTIFY_CLIENT_ID,
    scope: SCOPE,
    redirect_uri: REDIRECT_URI,
    state,
  },
)}`;

const exchangeCode = async (code) => {
  const basic = Buffer.from(
    `${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`,
  ).toString('base64');
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}` },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
    }),
  });
  const data = await response.json();
  if (!response.ok || !data.refresh_token) {
    throw new Error(
      `Token exchange failed (${response.status}): ${data.error} ${data.error_description ?? ''}`,
    );
  }
  return data.refresh_token;
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, REDIRECT_URI);
  if (url.pathname !== '/callback') {
    res.writeHead(404).end();
    return;
  }
  if (url.searchParams.get('state') !== state) {
    res.writeHead(400).end('State mismatch.');
    return;
  }

  try {
    const code = url.searchParams.get('code');
    if (!code) {
      throw new Error(
        `Authorization failed: ${url.searchParams.get('error') ?? 'no code'}`,
      );
    }
    const refreshToken = await exchangeCode(code);
    res.end('Done! You can close this tab and return to the terminal.');
    console.log(`\nSPOTIFY_REFRESH_TOKEN=${refreshToken}\n`);
    console.log('Update it in .env and in production, then redeploy.');
  } catch (error) {
    res.writeHead(500).end('Failed. See the terminal for details.');
    console.error(error.message);
    process.exitCode = 1;
  }
  server.close();
  server.closeAllConnections();
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Make sure ${REDIRECT_URI} is a redirect URI of the app.`);
  console.log(`Then open this URL to authorize:\n\n${authorizeUrl}`);
});
