let acceptedAccount;
let acceptedQuotes = new Set();
export async function browserQuotes(options) {
  const auth = new Headers(options.headers).get('Authorization') || '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth));
  const account = Array.from(new Uint8Array(digest)).join(',');
  if (acceptedAccount !== account) {
    acceptedAccount = account;
    acceptedQuotes = new Set();
  }
  return acceptedQuotes;
}

export function rememberQuote(tokens, token) {
  if (JSON.parse(token)[2] !== null) tokens.add(token);
}

// Retry only a specific pre-generation consent response. Network errors and
// incomplete paid calls are never replayed.
export async function fetchWithModelConsent(url, options) {
  const quotes = await browserQuotes(options);
  const headers = new Headers(options.headers);
  if (quotes.size) headers.set('X-Model-Consent', encodeURIComponent(JSON.stringify([...quotes])));
  const response = await fetch(url, {...options, headers});
  if (response.status !== 409) return response;
  const data = await response.clone().json().catch(() => null);
  if (!data?.modelConsent || !window.confirm(data.error)) return response;
  for (const token of data.modelConsent) rememberQuote(quotes, token);
  headers.set('X-Model-Consent', encodeURIComponent(JSON.stringify([...new Set([...quotes,...data.modelConsent])])));
  return fetch(url, {...options, headers});
}
