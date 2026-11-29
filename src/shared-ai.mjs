import {browserQuotes, rememberQuote} from './confirm.mjs';
import {chooseSuccessor, loadMetadata, ModelConsent} from './successor.mjs';
// Credentials belong to one explicitly selected provider. Network destinations are
// defined in code so a policy change can never redirect an existing API key.
const openAI = {
  base: 'https://api.openai.com/v1/',
  paths: { chat: 'chat/completions', speech: 'audio/speech', responses: 'responses' },
  async models(fetcher, options) {
    const response = await fetcher(this.base + 'models', options);
    if (!response.ok) return response;
    const { data } = await response.json();
    if (!Array.isArray(data)) throw Error('利用可能なモデル一覧を確認できません。');
    return new Set(data.map(entry => entry.id));
  },
  generate(fetcher, operation, model, options) {
    return fetcher(this.base + this.paths[operation], {
      ...options, method: 'POST', redirect: 'manual',
      body: JSON.stringify({ ...JSON.parse(options.body), model })
    });
  }
};

const providers = new Map([['openai', openAI]]);

// Register a trusted adapter at application startup. Provider selection is
// explicit per request. Each caller supplies credentials for that provider.
export function registerProvider(name, adapter) {
  if (providers.has(name) || !adapter?.paths || typeof adapter.models !== 'function' ||
      typeof adapter.generate !== 'function' || typeof adapter.metadata !== 'function')
    throw Error('無効または登録済みのAPI提供元です。');
  providers.set(name, adapter);
}

export function selectModel(profile, prices, available, preferred) {
  const limits = Object.entries(profile.ceiling);
  const eligible = id => {
    const price = prices[id];
    return available.has(id) && price && limits.length &&
      Object.keys(price).length === limits.length &&
      limits.every(([unit, limit]) => Number.isFinite(limit) && Number.isFinite(price[unit]) &&
        price[unit] >= 0 && price[unit] <= limit);
  };
  const choices = preferred && profile.approved.includes(preferred) ?
    [preferred, ...profile.approved.filter(id => id !== preferred)] : profile.approved;
  return choices.find(eligible);
}

// Retain only the latest browser account's digest and model IDs for one minute.
// Workers resolve per request and never share authenticated results between users.
let browserList;
async function listAvailable(adapter, fetcher, auth, signal) {
  const options = {headers: {Authorization: auth}, signal, cache: 'no-store', redirect: 'manual'};
  if (typeof window === 'undefined') return adapter.models(fetcher, options);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth));
  const account = Array.from(new Uint8Array(bytes)).join(',');
  if (browserList?.account === account && browserList.adapter === adapter && browserList.until > Date.now())
    return browserList.available;
  const available = await adapter.models(fetcher, options);
  if (available instanceof Set) browserList = {account, adapter, available, until: Date.now() + 60000};
  return available;
}

export async function discoverAI(options, {
  provider = 'openai', fetcher = fetch, loadPolicy, metadata, consent
} = {}) {
  const adapter = providers.get(provider);
  if (!adapter) throw Error('未対応のAPI提供元です。');
  const {signal} = options;
  const policyResponse = await (loadPolicy ? loadPolicy(signal) :
    fetch(new URL('./policy.json', import.meta.url), { signal, cache: 'no-store', credentials: 'omit', redirect: 'manual' }));
  if (!policyResponse.ok) throw Error('モデルの利用条件を読み込めませんでした。');
  const {profiles, prices} = await policyResponse.json();
  const auth = new Headers(options.headers).get('Authorization');
  if (!auth) throw Error('APIキーを設定してください。');
  const available = await listAvailable(adapter, fetcher, auth, signal);
  if (available instanceof Response) return available;
  return {
    available,
    previousProfile(id, prefix) {
      return Object.keys(profiles).find(name => name.startsWith(prefix) && profiles[name].approved.includes(id));
    },
    async resolve(profileName, preferred) {
      const entry = profiles[profileName];
      const profile = entry?.providers?.[provider] || entry;
      if (!profile || profile.provider !== provider || !Object.hasOwn(adapter.paths, profile.operation))
        throw Error('作品に対応するAPI設定がありません。');
      const model = selectModel(profile, prices[provider], available, preferred);
      if (model) return {operation: profile.operation, model};
      const candidate = chooseSuccessor(profile, available, await (metadata || adapter.metadata || loadMetadata)(signal));
      if (!candidate) throw Error('この作品の入力・出力に対応するモデルが見つかりません。');
      if (!candidate.within) {
        const notice = new ModelConsent(profileName,candidate);
        if (!consent?.includes(notice.token)) {
          if (typeof window === 'undefined') throw notice;
          const quotes = await browserQuotes(options);
          if (!quotes.has(notice.token)) {
            if (!window.confirm(notice.message)) throw notice;
            rememberQuote(quotes, notice.token);
          }
        }
      }
      return {operation: profile.operation, model: candidate.id};
    },
    async generate(operation, model, request) {
      const response = await adapter.generate(fetcher, operation, model, request);
      if (response.status === 404 || response.status === 403) browserList = undefined;
      return response;
    }
  };
}

export async function requestAI(profileName, options, config = {}) {
  const catalog = await discoverAI(options, config);
  if (catalog instanceof Response) return catalog;
  const {operation, model} = await catalog.resolve(profileName, config.preferred);
  return catalog.generate(operation, model, options);
}

export function readConsent(request) {
  try {
    const values = JSON.parse(decodeURIComponent(request.headers.get('X-Model-Consent') || '[]'));
    return Array.isArray(values) ? values.filter(v => typeof v === 'string') : [];
  } catch { return []; }
}
