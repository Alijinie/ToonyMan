import {
  AlienSsoClient,
  JwksCache,
  verifyIdToken,
} from '@alien-id/sso';
import {
  AuthFlowError,
  classifyPollError,
} from './errors.js';

const VERIFICATION_MESSAGE =
  'Alien returned a session that could not be verified. Please sign in again.';
const NETWORK_MESSAGE =
  'We could not reach Alien. Check your connection and try again.';

export function createAlienAuth({ providerAddress, ssoBaseUrl }) {
  const client = new AlienSsoClient({
    ssoBaseUrl,
    providerAddress,
  });
  const jwks = new JwksCache(`${ssoBaseUrl}/oauth/jwks`);

  async function verifyStoredIdToken() {
    const idToken = client.getIdToken();
    if (!idToken) return null;

    let keySet;
    try {
      keySet = await jwks.get();
    } catch (cause) {
      throw new AuthFlowError('network', NETWORK_MESSAGE, { cause });
    }

    try {
      const verified = await verifyIdToken(idToken, {
        jwks: keySet,
        expectedIssuer: ssoBaseUrl,
        expectedAudience: providerAddress,
      });
      return verified?.payload ?? null;
    } catch {
      return null;
    }
  }

  async function getVerifiedSession() {
    let userInfo;
    try {
      userInfo = await client.verifyAuth();
    } catch (cause) {
      const status = Number(cause?.status ?? cause?.response?.status);
      const message = String(cause?.message ?? '').toLowerCase();

      if (
        status === 401 ||
        message.includes('unauthorized') ||
        message.includes('sub mismatch')
      ) {
        client.logout();
        throw new AuthFlowError('verification', VERIFICATION_MESSAGE, {
          cause,
        });
      }

      throw new AuthFlowError('network', NETWORK_MESSAGE, { cause });
    }

    if (!userInfo) {
      client.logout();
      return null;
    }

    let claims;
    try {
      claims = await verifyStoredIdToken();
    } catch (error) {
      if (error instanceof AuthFlowError) throw error;
      throw new AuthFlowError('verification', VERIFICATION_MESSAGE, {
        cause: error,
      });
    }

    if (!claims || claims.sub !== userInfo.sub) {
      client.logout();
      return null;
    }

    return {
      subject: userInfo.sub,
      claims,
    };
  }

  return {
    async generate() {
      try {
        const response = await client.generateDeeplink();
        return {
          deepLink: response.deep_link,
          pollingCode: response.polling_code,
          expiresAt: response.expired_at,
        };
      } catch (cause) {
        throw new AuthFlowError(
          'generate',
          'We could not create an Alien sign-in request. Please try again.',
          { cause },
        );
      }
    },

    async poll(pollingCode) {
      let response;
      try {
        response = await client.pollAuth(pollingCode);
      } catch (cause) {
        throw new AuthFlowError(
          classifyPollError(cause),
          'Alien could not confirm this sign-in request.',
          { cause },
        );
      }

      if (!response?.status) {
        throw new AuthFlowError(
          'poll-failed',
          'Alien returned an unexpected sign-in response.',
        );
      }

      if (response.status === 'authorized' && !response.authorization_code) {
        throw new AuthFlowError(
          'poll-failed',
          'Alien approved the request without an authorization code.',
        );
      }

      return {
        status: response.status,
        authorizationCode: response.authorization_code,
      };
    },

    async complete(authorizationCode) {
      try {
        await client.exchangeToken(authorizationCode);
      } catch (cause) {
        client.logout();
        throw new AuthFlowError(
          'exchange',
          'Alien approved the request, but the one-time code could not be exchanged.',
          { cause },
        );
      }

      let session;
      try {
        session = await getVerifiedSession();
      } catch (error) {
        if (error instanceof AuthFlowError && error.code === 'network') {
          throw error;
        }
        client.logout();
        throw new AuthFlowError('verification', VERIFICATION_MESSAGE, {
          cause: error,
        });
      }

      if (!session) {
        client.logout();
        throw new AuthFlowError('verification', VERIFICATION_MESSAGE);
      }

      return session;
    },

    async restore() {
      if (!client.getAccessToken() && !client.getIdToken()) {
        client.logout();
        return null;
      }

      return getVerifiedSession();
    },

    getAccessToken() {
      return client.getAccessToken() || null;
    },

    logout() {
      client.logout();
    },
  };
}
