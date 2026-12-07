'use strict';

const { session } = require('electron');
const { VIDEO, GOOGLE_KEY } = require('./test-youtube-build.cjs');

// Only DGGr's private main-process chat API session is replaced. Guest destiny.gg reads, webhooks on
// loopback and normal browser sessions are unaffected. Every host in this session gets a local response.
module.exports = function serveChatApis() {
  const counts = { googleCalls: [], googleRejections: 0, kickRejections: 0, kickAuth: null };
  session.fromPartition('external-chats').protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    const json = (body, status = 200) => Response.json(body, { status });
    // Record unexpected non-Kick calls too: a release or legacy credential cleanup must contact no Google endpoint.
    if (!['https://api.kick.com', 'https://id.kick.com'].includes(url.origin)) {
      counts.googleCalls.push({
        host: url.hostname,
        path: url.pathname,
        method: request.method,
        fakeKeyHeader: request.headers.get('x-goog-api-key') === GOOGLE_KEY,
        keyInUrl: url.searchParams.has('key') || url.href.includes(GOOGLE_KEY),
      });
    }
    if (
      request.method === 'GET' &&
      url.origin === 'https://www.googleapis.com' &&
      url.pathname === '/youtube/v3/videos'
    ) {
      if (url.searchParams.get('id') === VIDEO)
        return json({ items: [{ id: VIDEO, liveStreamingDetails: { activeLiveChatId: 'fixture-chat' } }] });
      counts.googleRejections++;
      return json({ error: { errors: [{ reason: 'keyInvalid' }] } }, 400);
    }
    if (
      request.method === 'GET' &&
      url.origin === 'https://www.googleapis.com' &&
      url.pathname === '/youtube/v3/liveChat/messages'
    )
      return json({
        nextPageToken: 'next',
        pollingIntervalMillis: 60000,
        items: [
          {
            id: 'from-api',
            snippet: { type: 'textMessageEvent', displayMessage: 'from the local chat API' },
            authorDetails: { displayName: 'FixtureViewer' },
          },
        ],
      });
    if (request.method === 'GET' && url.href === 'https://api.kick.com/public/v1/public-key')
      return json({ data: { public_key: '-----BEGIN PUBLIC KEY-----\nfixture\n-----END PUBLIC KEY-----' } }, 200);
    if (counts.kickAuth && request.method === 'GET' && url.href === 'https://api.kick.com/public/v1/users')
      return counts.kickAuth('account');
    if (request.method === 'POST' && url.href === 'https://id.kick.com/oauth/token') {
      if (counts.kickAuth) {
        const grant = new URLSearchParams(await request.text()).get('grant_type');
        if (grant === 'authorization_code' || grant === 'refresh_token') return counts.kickAuth(grant);
      }
      counts.kickRejections++;
      return json({ error: 'invalid_client' }, 401);
    }
    return json({ error: 'unexpected guest fixture request' }, 403);
  });
  return counts;
};
