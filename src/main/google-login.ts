/** The website owns Google OAuth. Start a new destiny.gg session in the system browser. */
export function googleLoginUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    return (
      ['https:', 'http:'].includes(url.protocol) &&
      (host === 'accounts.google.com' || host.endsWith('.accounts.google.com'))
    );
  } catch {
    return false;
  }
}

/** The live destiny.gg form submits the provider name to its own /login endpoint. */
export function googleLoginPost(raw: string, method: string, data?: ReadonlyArray<{ bytes?: Buffer }>): boolean {
  if (method !== 'POST' || !data?.length) return false;
  const url = new URL(raw);
  if (!['https://www.destiny.gg', 'https://destiny.gg'].includes(url.origin) || !/^\/login\/?$/.test(url.pathname))
    return false;
  const chunks = data.flatMap(({ bytes }) => (bytes ? [bytes] : []));
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8')).getAll('authProvider').includes('google');
}
