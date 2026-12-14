import crypto from 'node:crypto';
import type { SocialPlatform, OAuthPlatformConfigStatus } from '../src/types/index.ts';
import { PLATFORM_META } from '../src/types/index.ts';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;

export const STATE_COOKIE_NAME = 'socialpulse_oauth_state_nonce';

interface PlatformOAuthProviderConfig {
  platform: SocialPlatform;
  clientIdEnv: string;
  clientSecretEnv: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string;
  usesPkce?: boolean;
  usesBasicAuth?: boolean;
}

export const OAUTH_PROVIDERS: Record<SocialPlatform, PlatformOAuthProviderConfig> = {
  instagram: {
    platform: 'instagram',
    clientIdEnv: 'META_CLIENT_ID',
    clientSecretEnv: 'META_CLIENT_SECRET',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scopes: 'instagram_basic,instagram_manage_insights,pages_show_list,pages_read_engagement',
  },
  facebook: {
    platform: 'facebook',
    clientIdEnv: 'META_CLIENT_ID',
    clientSecretEnv: 'META_CLIENT_SECRET',
    authorizeUrl: 'https://www.facebook.com/v21.0/dialog/oauth',
    tokenUrl: 'https://graph.facebook.com/v21.0/oauth/access_token',
    scopes: 'pages_show_list,pages_read_engagement,read_insights',
  },
  youtube: {
    platform: 'youtube',
    clientIdEnv: 'YOUTUBE_CLIENT_ID',
    clientSecretEnv: 'YOUTUBE_CLIENT_SECRET',
    authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes:
      'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly',
  },
  linkedin: {
    platform: 'linkedin',
    clientIdEnv: 'LINKEDIN_CLIENT_ID',
    clientSecretEnv: 'LINKEDIN_CLIENT_SECRET',
    authorizeUrl: 'https://www.linkedin.com/oauth/v2/authorization',
    tokenUrl: 'https://www.linkedin.com/oauth/v2/accessToken',
    scopes: 'r_organization_social rw_organization_admin r_basicprofile',
  },
  tiktok: {
    platform: 'tiktok',
    clientIdEnv: 'TIKTOK_CLIENT_ID',
    clientSecretEnv: 'TIKTOK_CLIENT_SECRET',
    authorizeUrl: 'https://www.tiktok.com/v2/auth/authorize/',
    tokenUrl: 'https://open.tiktokapis.com/v2/oauth/token/',
    scopes: 'user.info.basic,user.info.stats,video.list',
  },
  x: {
    platform: 'x',
    clientIdEnv: 'X_CLIENT_ID',
    clientSecretEnv: 'X_CLIENT_SECRET',
    authorizeUrl: 'https://twitter.com/i/oauth2/authorize',
    tokenUrl: 'https://api.twitter.com/2/oauth2/token',
    scopes: 'tweet.read users.read offline.access',
    usesPkce: true,
    usesBasicAuth: true,
  },
};

interface PendingOAuthState {
  nonceHash: string;
  platform: SocialPlatform;
  businessId: string;
  userId: string;
  codeVerifier?: string;
  expiresAt: number;
}

interface EncryptedTokenRecord {
  platform: SocialPlatform;
  businessId: string;
  userId: string;
  encryptedAccessToken: string;
  encryptedRefreshToken?: string;
  expiresAt?: number;
  lastSyncedAt?: number;
  status: 'connected' | 'reauth_required';
}

const globalStore = globalThis as typeof globalThis & {
  __spOAuthStates?: Map<string, PendingOAuthState>;
  __spEncryptedTokens?: Map<string, EncryptedTokenRecord>;
  __spEncryptionKey?: Buffer;
};

const pendingStates = (globalStore.__spOAuthStates ??= new Map());
const encryptedTokenVault = (globalStore.__spEncryptedTokens ??= new Map());

function getEncryptionKey(): Buffer {
  if (!globalStore.__spEncryptionKey) {
    const rawEnv = process.env['OAUTH_TOKEN_ENCRYPTION_KEY'];
    if (rawEnv && rawEnv.trim().length > 0) {
      globalStore.__spEncryptionKey = crypto.createHash('sha256').update(rawEnv).digest();
    } else {
      globalStore.__spEncryptionKey = crypto.randomBytes(32);
    }
  }
  return globalStore.__spEncryptionKey;
}

export function encryptToken(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptToken(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted token format');
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(ivHex, 'hex'),
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin();
}

export function getPlatformCallbackUrl(platform: SocialPlatform): string {
  return `${getAppUrl()}/auth/callback/${platform}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function getOAuthConfigStatus(): OAuthPlatformConfigStatus[] {
  return (Object.keys(OAUTH_PROVIDERS) as SocialPlatform[]).map((platform) => {
    const provider = OAUTH_PROVIDERS[platform];
    const meta = PLATFORM_META[platform];
    const configured = Boolean(
      process.env[provider.clientIdEnv] && process.env[provider.clientSecretEnv],
    );
    return {
      platform,
      configured,
      callbackUrl: getPlatformCallbackUrl(platform),
      requiredEnvVars: [provider.clientIdEnv, provider.clientSecretEnv],
      developerPortal: meta.developerPortal,
      approvalNotes: meta.approvalNotes,
    };
  });
}

export function buildOAuthAuthorizeUrl(
  platform: SocialPlatform,
  businessId: string,
  userId: string,
): { url: string; nonce: string } {
  const provider = OAUTH_PROVIDERS[platform];
  const clientId = process.env[provider.clientIdEnv];
  if (!clientId) {
    throw new Error(
      `${provider.clientIdEnv} is not configured in Settings > Secrets. Add official developer credentials or use CSV Import / Demo Mode.`,
    );
  }

  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const pkce = provider.usesPkce ? createPkcePair() : undefined;

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    platform,
    businessId,
    userId,
    codeVerifier: pkce?.verifier,
    expiresAt: now + STATE_TTL_MS,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getPlatformCallbackUrl(platform),
    response_type: 'code',
    scope: provider.scopes,
    state,
  });

  if (platform === 'youtube') {
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
  }
  if (platform === 'tiktok') {
    params.delete('client_id');
    params.set('client_key', clientId);
  }
  if (pkce) {
    params.set('code_challenge', pkce.challenge);
    params.set('code_challenge_method', 'S256');
  }

  return {
    url: `${provider.authorizeUrl}?${params.toString()}`,
    nonce,
  };
}

export function consumePendingOAuthState(
  state: string | undefined,
  cookieNonce: string | undefined,
  expectedPlatform: SocialPlatform,
): PendingOAuthState | null {
  if (!state || !cookieNonce) return null;
  const entry = pendingStates.get(state);
  if (!entry) return null;
  pendingStates.delete(state);
  if (entry.expiresAt <= Date.now()) return null;
  if (entry.platform !== expectedPlatform) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export async function exchangeCodeAndStoreToken(
  platform: SocialPlatform,
  code: string,
  stateEntry: PendingOAuthState,
): Promise<{ accountName: string; username: string; followers: number }> {
  const provider = OAUTH_PROVIDERS[platform];
  const clientId = process.env[provider.clientIdEnv] || '';
  const clientSecret = process.env[provider.clientSecretEnv] || '';
  const redirectUri = getPlatformCallbackUrl(platform);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded',
  };

  const bodyParams = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });

  if (provider.usesBasicAuth) {
    headers['Authorization'] = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
  } else if (platform === 'tiktok') {
    bodyParams.set('client_key', clientId);
    bodyParams.set('client_secret', clientSecret);
  } else {
    bodyParams.set('client_id', clientId);
    bodyParams.set('client_secret', clientSecret);
  }

  if (stateEntry.codeVerifier) {
    bodyParams.set('code_verifier', stateEntry.codeVerifier);
  }

  const tokenResp = await fetch(provider.tokenUrl, {
    method: 'POST',
    headers,
    body: bodyParams,
  });

  const tokenData = (await tokenResp.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  };

  if (!tokenResp.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'OAuth token exchange failed');
  }

  const vaultKey = `${stateEntry.businessId}:${platform}`;
  encryptedTokenVault.set(vaultKey, {
    platform,
    businessId: stateEntry.businessId,
    userId: stateEntry.userId,
    encryptedAccessToken: encryptToken(tokenData.access_token),
    encryptedRefreshToken: tokenData.refresh_token ? encryptToken(tokenData.refresh_token) : undefined,
    expiresAt: tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : undefined,
    lastSyncedAt: Date.now(),
    status: 'connected',
  });

  // Fetch basic profile via official platform API where available
  const profile = await fetchOfficialAccountProfile(platform, tokenData.access_token);
  return profile;
}

async function fetchOfficialAccountProfile(
  platform: SocialPlatform,
  accessToken: string,
): Promise<{ accountName: string; username: string; followers: number }> {
  try {
    if (platform === 'youtube') {
      const resp = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          items?: Array<{
            snippet?: { title?: string; customUrl?: string };
            statistics?: { subscriberCount?: string };
          }>;
        };
        const ch = data.items?.[0];
        if (ch) {
          return {
            accountName: ch.snippet?.title || 'YouTube Channel',
            username: ch.snippet?.customUrl || '@youtube',
            followers: Number(ch.statistics?.subscriberCount || 0),
          };
        }
      }
    } else if (platform === 'facebook' || platform === 'instagram') {
      const resp = await fetch(
        `https://graph.facebook.com/v21.0/me/accounts?fields=name,username,fan_count,instagram_business_account{name,username,followers_count}&access_token=${encodeURIComponent(accessToken)}`,
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          data?: Array<{
            name?: string;
            username?: string;
            fan_count?: number;
            instagram_business_account?: {
              name?: string;
              username?: string;
              followers_count?: number;
            };
          }>;
        };
        const page = data.data?.[0];
        if (platform === 'instagram' && page?.instagram_business_account) {
          return {
            accountName: page.instagram_business_account.name || 'Instagram Business',
            username: `@${page.instagram_business_account.username || 'instagram'}`,
            followers: Number(page.instagram_business_account.followers_count || 0),
          };
        }
        if (page) {
          return {
            accountName: page.name || 'Facebook Page',
            username: page.username ? `@${page.username}` : '@facebook_page',
            followers: Number(page.fan_count || 0),
          };
        }
      }
    } else if (platform === 'x') {
      const resp = await fetch(
        'https://api.twitter.com/2/users/me?user.fields=public_metrics,name,username',
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          data?: { name?: string; username?: string; public_metrics?: { followers_count?: number } };
        };
        if (data.data) {
          return {
            accountName: data.data.name || 'X Account',
            username: `@${data.data.username || 'x_user'}`,
            followers: Number(data.data.public_metrics?.followers_count || 0),
          };
        }
      }
    }
  } catch (err) {
    console.error(`Official profile fetch warning for ${platform}:`, err);
  }

  return {
    accountName: `${PLATFORM_META[platform].name} Connected Account`,
    username: `@${platform}_connected`,
    followers: 0,
  };
}

export function getTokenSyncStatus(businessId: string, platform: SocialPlatform) {
  const record = encryptedTokenVault.get(`${businessId}:${platform}`);
  if (!record) {
    return { hasToken: false, status: 'disconnected' as const, expired: false };
  }
  const expired = Boolean(record.expiresAt && record.expiresAt <= Date.now());
  return {
    hasToken: true,
    status: expired ? ('reauth_required' as const) : record.status,
    expired,
    lastSyncedAt: record.lastSyncedAt ? new Date(record.lastSyncedAt).toISOString() : undefined,
  };
}

export function revokeStoredToken(businessId: string, platform: SocialPlatform): void {
  encryptedTokenVault.delete(`${businessId}:${platform}`);
}

export async function runPlatformSync(businessId: string, platform: SocialPlatform) {
  const vaultKey = `${businessId}:${platform}`;
  const record = encryptedTokenVault.get(vaultKey);
  if (!record) {
    return {
      synced: false,
      needsReauth: false,
      message: `No active OAuth token stored for ${PLATFORM_META[platform].name}. Connect via official OAuth or import updated CSV metrics.`,
    };
  }
  if (record.expiresAt && record.expiresAt <= Date.now()) {
    record.status = 'reauth_required';
    return {
      synced: false,
      needsReauth: true,
      message: `${PLATFORM_META[platform].name} access token has expired. Please reconnect your account.`,
    };
  }

  const accessToken = decryptToken(record.encryptedAccessToken);
  const profile = await fetchOfficialAccountProfile(platform, accessToken);
  record.lastSyncedAt = Date.now();
  return {
    synced: true,
    needsReauth: false,
    profile,
    syncedAt: new Date(record.lastSyncedAt).toISOString(),
    message: `Synchronized ${PLATFORM_META[platform].name} via ${PLATFORM_META[platform].apiName}.`,
  };
}

export function getDecryptedAccessToken(
  businessId: string,
  platform: SocialPlatform,
): { accessToken: string; status: 'connected' | 'reauth_required' } | null {
  const key = `${businessId}:${platform}`;
  const record = encryptedTokenVault.get(key);
  if (!record) return null;
  try {
    return {
      accessToken: decryptToken(record.encryptedAccessToken),
      status: record.status,
    };
  } catch {
    return null;
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  platform: SocialPlatform,
  payloadData?: { accountName?: string; username?: string; followers?: number; error?: string },
): string {
  const grantedPermissions = OAUTH_PROVIDERS[platform].scopes
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const msg = success
    ? {
        type: 'OAUTH_AUTH_SUCCESS',
        platform,
        accountName: payloadData?.accountName,
        username: payloadData?.username,
        followers: payloadData?.followers ?? 0,
        grantedPermissions,
      }
    : {
        type: 'OAUTH_AUTH_ERROR',
        platform,
        error: payloadData?.error || 'Authentication failed',
      };

  const safeJson = JSON.stringify(msg).replace(/</g, '\\u003c');
  const statusText = success
    ? `${PLATFORM_META[platform].name} connected successfully. Closing window...`
    : `Could not connect ${PLATFORM_META[platform].name}. You can close this window and retry.`;

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>SocialPulse AI — OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;padding:24px;color:#0f172a;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

