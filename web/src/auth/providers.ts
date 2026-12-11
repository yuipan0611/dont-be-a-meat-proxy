import { createHash } from 'node:crypto';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';

export const PROVIDER_NAMES = Object.freeze({ discord: 'Discord', github: 'GitHub', google: 'Google' });

interface ProviderDefinition {
  issuer: string; authorize: string; token: string; profile?: string; scope: string;
  pkce?: boolean; oidc?: boolean;
  subject?: (user: any) => string | null; hint?: (user: any) => string | null;
}

export function createProviders({ config, origin, fetchImpl = fetch, now = Date.now }) {
  const json = async (url, opts) => {
    const response = await fetchImpl(url, { ...opts, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('OAuth endpoint refused request');
    return response.json();
  };
  const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
    [customFetch]: fetchImpl, timeoutDuration: 8000,
  });
  const definitions: Record<string, ProviderDefinition> = {
    discord: {
      issuer: 'https://discord.com',
      authorize: 'https://discord.com/oauth2/authorize',
      token: 'https://discord.com/api/oauth2/token',
      profile: 'https://discord.com/api/v10/users/@me',
      scope: 'identify',
      subject: user => /^[0-9]{17,20}$/.test(user.id) && typeof user.id === 'string' ? user.id : null,
      hint: user => user.username,
    },
    github: {
      issuer: 'https://github.com',
      authorize: 'https://github.com/login/oauth/authorize',
      token: 'https://github.com/login/oauth/access_token',
      profile: 'https://api.github.com/user',
      scope: '',
      pkce: true,
      subject: user => Number.isSafeInteger(user.id) && user.id > 0 ? String(user.id) : null,
      hint: user => /^[A-Za-z0-9-]{1,39}$/.test(user.login) ? user.login : null,
    },
    google: {
      issuer: 'https://accounts.google.com',
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      scope: 'openid',
      pkce: true,
      oidc: true,
    },
  };

  return new Map(Object.entries(definitions).filter(([name]) => config[name]).map(([name, d]) => {
    const { clientId, clientSecret } = config[name];
    const redirectUri = origin + (name === 'discord' ? '/auth/callback' : '/auth/callback/' + name);
    // GitHub sends RFC 9207 iss=https://github.com/login/oauth on callbacks since 2026-04; accept it alongside the base issuer.
    const issuers = d.oidc ? [d.issuer, 'accounts.google.com']
      : name === 'github' ? [d.issuer, 'https://github.com/login/oauth'] : [d.issuer];
    return [name, {
      issuers,
      pkce: d.pkce,
      oidc: d.oidc,
      authorizeUrl({ state, verifier, nonce }: { state: string; verifier?: string; nonce?: string }) {
        const url = new URL(d.authorize);
        // The search setter stringifies the parameters.
        url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: d.scope, state }) as unknown as string;
        if (d.pkce) {
          url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
          url.searchParams.set('code_challenge_method', 'S256');
        }
        if (d.oidc) url.searchParams.set('nonce', nonce);
        return url.href;
      },
      exchange({ code, verifier }) {
        return json(d.token, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri,
            ...(name !== 'github' ? { grant_type: 'authorization_code' } : {}),
            ...(d.pkce ? { code_verifier: verifier } : {}),
          }),
        });
      },
      async identity(token, { nonce }) {
        if (d.oidc) {
          const { payload } = await jwtVerify(token.id_token, jwks, {
            issuer: issuers, audience: clientId, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
            currentDate: new Date(now()), maxTokenAge: '1h',
          });
          if (payload.aud !== clientId || (payload.azp !== undefined && payload.azp !== clientId) || payload.nonce !== nonce ||
            typeof payload.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(payload.sub)) throw new Error('Invalid OIDC identity');
          return { subject: payload.sub, displayHint: null };
        }
        if (typeof token.access_token !== 'string' || !token.access_token || (name === 'github' && token.scope)) {
          throw new Error('Invalid OAuth token response');
        }
        const user = await json(d.profile, { headers: {
          Authorization: 'Bearer ' + token.access_token, Accept: 'application/json', 'User-Agent': 'hub-project-guide',
        } });
        const subject = d.subject(user);
        if (!subject) throw new Error('Invalid OAuth identity');
        const hint = d.hint(user);
        return { subject, displayHint: typeof hint === 'string' ? hint.slice(0, 120) : null };
      },
    }];
  }));
}
