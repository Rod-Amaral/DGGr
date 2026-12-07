'use strict';

const { session } = require('electron');

// Only DGGr's private main-process chat API session is replaced. Guest destiny.gg reads, webhooks on
// loopback and normal browser sessions are unaffected. Every host in this session gets a local response.
module.exports = function serveChatApis() {
  const counts = { googleRejections: 0, kickRejections: 0, kickAuth: null };
  session.fromPartition('external-chats').protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    const json = (body, status) => Response.json(body, { status });
    if (
      request.method === 'GET' &&
      url.origin === 'https://www.googleapis.com' &&
      url.pathname === '/youtube/v3/videos'
    ) {
      counts.googleRejections++;
      return json({ error: { errors: [{ reason: 'keyInvalid' }] } }, 400);
    }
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
