import { describe, expect, it } from 'vitest';
import { readAuthConfig } from './config.js';

describe('readAuthConfig', () => {
  it('uses the public SSO issuer by default', () => {
    const config = readAuthConfig({
      VITE_ALIEN_PROVIDER_ADDRESS: 'provider_demo',
    });

    expect(config).toEqual({
      configured: true,
      providerAddress: 'provider_demo',
      ssoBaseUrl: 'https://sso.alien-api.com',
    });
  });

  it('trims values and removes trailing slashes from the issuer', () => {
    const config = readAuthConfig({
      VITE_ALIEN_PROVIDER_ADDRESS: '  provider_demo  ',
      VITE_ALIEN_SSO_BASE_URL: ' https://sso.example.test/ ',
    });

    expect(config).toEqual({
      configured: true,
      providerAddress: 'provider_demo',
      ssoBaseUrl: 'https://sso.example.test',
    });
  });

  it('rejects an empty or placeholder provider address', () => {
    expect(
      readAuthConfig({ VITE_ALIEN_PROVIDER_ADDRESS: '' }).configured,
    ).toBe(false);
    expect(
      readAuthConfig({
        VITE_ALIEN_PROVIDER_ADDRESS: 'your-provider-address',
      }).configured,
    ).toBe(false);
  });
});
