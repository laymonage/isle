// Get new Spotify refresh tokens. They expire 6 months after authorization:
// https://developer.spotify.com/blog/2026-06-18-refresh-token-expiration
//
// Usage: npm run spotify:auth [isle] [spotify-to-github]
// Without arguments, both tokens are renewed.
//
// REDIRECT_URI must be registered in the Spotify app's dashboard settings.
// Updating the repositories' secrets requires an authenticated GitHub CLI (gh).

import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';

const PORT = 8888;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/callback`;
const ENV_FILE = '.env';

const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN } =
  process.env;

const saveToEnvFile = (token) => {
  const line = `SPOTIFY_REFRESH_TOKEN=${token}`;
  const env = readFileSync(ENV_FILE, 'utf8');
  const pattern = /^SPOTIFY_REFRESH_TOKEN=.*$/m;
  writeFileSync(
    ENV_FILE,
    pattern.test(env)
      ? env.replace(pattern, () => line)
      : `${env.trimEnd()}\n${line}\n`,
  );
  console.log(`isle: updated ${ENV_FILE}.`);
};

const saveToGitHub = (repo, workflowFile, token) => {
  // Refresh tokens only work with the app that issued them, so keep the app's
  // credentials in sync as well.
  const secrets = {
    SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET,
    SPOTIFY_REFRESH_TOKEN: token,
  };
  for (const [name, value] of Object.entries(secrets)) {
    // Pass the value through stdin to keep it out of the process list
    execFileSync('gh', ['secret', 'set', name, '--repo', repo], {
      input: value,
      stdio: ['pipe', 'ignore', 'inherit'],
    });
  }
  // GitHub disables scheduled workflows after 60 days without repo activity
  const workflow = `repos/${repo}/actions/workflows/${workflowFile}`;
  execFileSync('gh', ['api', '-X', 'PUT', `${workflow}/enable`]);
  execFileSync('gh', ['workflow', 'run', workflowFile, '--repo', repo]);
  console.log(`${repo}: updated secrets and started the workflow.`);
};

const TARGETS = {
  isle: {
    scopes: ['user-read-currently-playing'],
    save: (token) => {
      saveToEnvFile(token);
      // Redeploys the site with the new token
      saveToGitHub('laymonage/isle', 'ci.yml', token);
    },
  },
  'spotify-to-github': {
    scopes: [
      'playlist-modify-private',
      'playlist-modify-public',
      'playlist-read-collaborative',
      'playlist-read-private',
      'user-follow-read',
      'user-library-read',
      'user-read-playback-position',
      'user-read-private',
      'user-top-read',
    ],
    save: (token) =>
      saveToGitHub('laymonage/spotify-to-github', 'run.yml', token),
  },
};

const requestToken = async (params) => {
  const basic = Buffer.from(
    `${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`,
  ).toString('base64');
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}` },
    body: new URLSearchParams(params),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Token request failed (${response.status}): ${text}`);
  }
  return JSON.parse(text);
};

const authorize = (name) =>
  new Promise((resolve, reject) => {
    const state = randomBytes(16).toString('hex');
    const authorizeUrl = `https://accounts.spotify.com/authorize?${new URLSearchParams(
      {
        response_type: 'code',
        client_id: SPOTIFY_CLIENT_ID,
        scope: TARGETS[name].scopes.join(' '),
        redirect_uri: REDIRECT_URI,
        state,
      },
    )}`;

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

      let settle;
      try {
        const code = url.searchParams.get('code');
        if (!code) {
          throw new Error(
            `Authorization failed: ${url.searchParams.get('error') ?? 'no code'}`,
          );
        }
        const { refresh_token } = await requestToken({
          grant_type: 'authorization_code',
          code,
          redirect_uri: REDIRECT_URI,
        });
        if (!refresh_token) throw new Error('No refresh token returned.');
        res.end(`Authorized ${name}. Return to the terminal.`);
        settle = () => resolve(refresh_token);
      } catch (error) {
        res.writeHead(500).end('Failed. See the terminal for details.');
        settle = () => reject(error);
      }
      server.close(settle);
      server.closeIdleConnections();
    });

    server.on('error', reject);
    server.listen(PORT, '127.0.0.1', () => {
      console.log(`\nOpen this URL to authorize ${name}:\n\n${authorizeUrl}\n`);
    });
  });

// Returns the token to keep, as Spotify may replace it when it is used
const checkToken = async (token) => {
  const { refresh_token } = await requestToken({
    grant_type: 'refresh_token',
    refresh_token: token,
  });
  return refresh_token ?? token;
};

const main = async () => {
  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
    throw new Error(
      `Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in ${ENV_FILE}.`,
    );
  }
  const args = process.argv.slice(2);
  const unknown = args.filter((name) => !Object.hasOwn(TARGETS, name));
  if (unknown.length) throw new Error(`Unknown target: ${unknown.join(', ')}`);
  const names = args.length ? [...new Set(args)] : Object.keys(TARGETS);

  // Fail before logging in if gh is missing or not authenticated
  execFileSync('gh', ['auth', 'status'], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  console.log(`Make sure ${REDIRECT_URI} is a redirect URI of the app.`);
  const tokens = {};
  for (const name of names) {
    tokens[name] = await authorize(name);
  }

  // Only check the tokens once all logins are done, to make sure that a later
  // login did not invalidate an earlier token.
  if (!tokens.isle && SPOTIFY_REFRESH_TOKEN) {
    try {
      const kept = await checkToken(SPOTIFY_REFRESH_TOKEN);
      console.log("isle: existing token still works after the other's login.");
      if (kept !== SPOTIFY_REFRESH_TOKEN) TARGETS.isle.save(kept);
    } catch (error) {
      console.error(`isle: existing token does not work. ${error.message}`);
      process.exitCode = 1;
    }
  }
  for (const name of names) {
    try {
      const token = await checkToken(tokens[name]);
      console.log(`${name}: new token works.`);
      TARGETS[name].save(token);
    } catch (error) {
      console.error(`${name}: failed. ${error.message}`);
      process.exitCode = 1;
    }
  }
};

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
