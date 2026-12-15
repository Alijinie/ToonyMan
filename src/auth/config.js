const DEFAULT_SSO_BASE_URL = 'https://sso.alien-api.com';
const PLACEHOLDER_PROVIDER = 'your-provider-address';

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
