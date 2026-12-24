const DEFAULT_SSO_BASE_URL = 'https://sso.alien-api.com';
const PLACEHOLDER_PROVIDER = 'your-provider-address';

const DEFAULT_MINIAPP_ADDRESS = '0000000e040000000000209d894165ef';
const DEFAULT_MINIAPP_SLUG = 'toon-man';

export function readAuthConfig(env = import.meta.env) {
  const providerAddress = String(env.VITE_ALIEN_PROVIDER_ADDRESS ?? '').trim();
  const ssoBaseUrl = (
    String(env.VITE_ALIEN_SSO_BASE_URL ?? '').trim() || DEFAULT_SSO_BASE_URL
  ).replace(/\/+$/, '');

  return {
    configured:
      Boolean(providerAddress) &&
      providerAddress.toLowerCase() !== PLACEHOLDER_PROVIDER,
    providerAddress,
    ssoBaseUrl,
  };
}

export function readAppConfig(env = import.meta.env) {
  const sso = readAuthConfig(env);
  const apiBaseUrl = String(env.VITE_API_BASE_URL ?? '')
    .trim()
    .replace(/\/+$/, '');
  const miniAppAddress =
    String(env.VITE_ALIEN_MINIAPP_ADDRESS ?? '').trim() ||
    DEFAULT_MINIAPP_ADDRESS;
  const miniAppSlug =
    String(env.VITE_ALIEN_MINIAPP_SLUG ?? '').trim() || DEFAULT_MINIAPP_SLUG;

  return {
    sso,
    apiBaseUrl,
    apiConfigured: Boolean(apiBaseUrl),
    miniAppAddress,
    miniAppSlug,
    miniAppDeepLink: `https://alien.app/miniapp/${miniAppSlug}`,
  };
}

