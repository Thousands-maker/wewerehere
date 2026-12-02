import test from 'node:test';
import assert from 'node:assert/strict';
import { beginGoogleSignIn, readAuthReturnError } from '../data.js';

const site = 'https://thousands-maker.github.io/wewerehere/';
function authClient() {
  const calls = [];
  return {
    calls,
    auth: { async signInWithOAuth(input) { calls.push(input); return { data: { provider: 'google', url: 'https://example.supabase.co/auth/v1/authorize' }, error: null }; } }
  };
}
const providerSettings = google => async () => ({ ok: true, json: async () => ({ external: { google } }) });

test('disabled Google provider never starts OAuth and leaves email available', async () => {
  const client = authClient();
  await assert.rejects(beginGoogleSignIn(client, { href: site, request: providerSettings(false) }), /Google sign-in isn’t available yet\. You can still use email\./);
  assert.equal(client.calls.length, 0);
});

test('provider settings failures never navigate away and offer a retry', async () => {
  for (const request of [
    async () => { throw new TypeError('Network failure'); },
    async () => { throw new DOMException('Aborted', 'AbortError'); },
    async () => ({ ok: false }),
    async () => ({ ok: true, json: async () => ({ external: {} }) }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('Invalid JSON'); } })
  ]) {
    const client = authClient();
    await assert.rejects(beginGoogleSignIn(client, { href: site, request }), /Check your connection and try again/);
    assert.equal(client.calls.length, 0);
  }
});

test('Google OAuth returns to the project root without carrying invitations or callback data', async () => {
  for (const href of [site + '?invite=sample-invite&redirect_to=https%3A%2F%2Funtrusted.example%2F#view', site + 'index.html?preview=1#access_token=example-token']) {
    const client = authClient();
    let preflight;
    const result = await beginGoogleSignIn(client, {
      href,
      request: async (url, options) => { preflight = { url, options }; return { ok: true, json: async () => ({ external: { google: true } }) }; }
    });
    assert.equal(result.provider, 'google');
    assert.match(preflight.url, /^https:\/\/[^/]+\.supabase\.co\/auth\/v1\/settings$/);
    assert.ok(preflight.options.headers.apikey.startsWith('sb_publishable_'));
    assert.equal(preflight.options.cache, 'no-store');
    assert.equal(preflight.options.credentials, 'omit');
    assert.ok(preflight.options.signal instanceof AbortSignal);
    assert.deepEqual(client.calls, [{ provider: 'google', options: { redirectTo: site, queryParams: { prompt: 'select_account' } } }]);
  }
});

test('OAuth startup errors are shown without exposing provider details', async () => {
  const client = { auth: { async signInWithOAuth() { return { data: null, error: { message: 'Internal provider details' } }; } } };
  await assert.rejects(beginGoogleSignIn(client, { href: site, request: providerSettings(true) }), /^Error: Google sign-in could not start\. Please try again\.$/);
});

test('cancelled callbacks remove only error fields and preserve pending invitations and anchors', () => {
  assert.deepEqual(readAuthReturnError(site + '?invite=sample%20invite&error=access_denied&error_description=private%20details#view'), {
    message: 'Google sign-in was cancelled. You can try again or use email.',
    cleanUrl: site + '?invite=sample%20invite#view'
  });
  assert.deepEqual(readAuthReturnError(site + '?keep=yes#tab=gallery&error=access_denied&error_code=user_cancelled&error_description=details'), {
    message: 'Google sign-in was cancelled. You can try again or use email.',
    cleanUrl: site + '?keep=yes#tab=gallery'
  });
});

test('failed callback descriptions are replaced with safe retry text', () => {
  const result = readAuthReturnError(site + '#error=server_error&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
  assert.deepEqual(result, { message: 'Sign-in could not be completed. Please try again.', cleanUrl: site });
});

test('successful callbacks and ordinary navigation remain untouched', () => {
  for (const href of [site, site + '#view', site + '?code=example-code&invite=sample', site + '#access_token=example-token&refresh_token=example-refresh&token_type=bearer']) {
    assert.equal(readAuthReturnError(href), null);
  }
  assert.equal(readAuthReturnError('not a URL'), null);
  const mixed = readAuthReturnError(site + '?error=server_error&code=example-code#access_token=example-token');
  assert.equal(mixed.cleanUrl, site + '?code=example-code#access_token=example-token');
});
