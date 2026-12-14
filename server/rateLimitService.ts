import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from './authMiddleware.ts';
import { extractBusinessId } from './rbacService.ts';

export type RateLimitCategory =
  | 'gemini_ai'
  | 'image_design'
  | 'video_gen'
  | 'voiceover_gen'
  | 'oauth'
  | 'publishing'
  | 'drive_storage';

export interface CategoryLimitConfig {
  windowMs: number;
  maxPerUser: number;
  maxPerBusiness: number;
  label: string;
}

export const RATE_LIMIT_POLICIES: Record<RateLimitCategory, CategoryLimitConfig> = {
  gemini_ai: {
    windowMs: 60_000,
    maxPerUser: 20,
    maxPerBusiness: 45,
    label: 'Gemini AI requests',
  },
  image_design: {
    windowMs: 60_000,
    maxPerUser: 12,
    maxPerBusiness: 25,
    label: 'Content & design generation',
  },
  video_gen: {
    windowMs: 60_000,
    maxPerUser: 8,
    maxPerBusiness: 16,
    label: 'Video studio generation',
  },
  voiceover_gen: {
    windowMs: 60_000,
    maxPerUser: 8,
    maxPerBusiness: 16,
    label: 'Voice-over generation',
  },
  oauth: {
    windowMs: 60_000,
    maxPerUser: 15,
    maxPerBusiness: 30,
    label: 'OAuth integration requests',
  },
  publishing: {
    windowMs: 60_000,
    maxPerUser: 10,
    maxPerBusiness: 20,
    label: 'Social publishing requests',
  },
  drive_storage: {
    windowMs: 60_000,
    maxPerUser: 60,
    maxPerBusiness: 120,
    label: 'Google Drive storage & document operations',
  },
};

interface WindowCounter {
  timestamps: number[];
}

export class ScopedRateLimitStore {
  private buckets = new Map<string, WindowCounter>();

  checkAndConsume(
    key: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number; limit: number } {
    const cutoff = now - windowMs;
    const entry = this.buckets.get(key) || { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > cutoff);

    if (entry.timestamps.length >= limit) {
      const oldest = entry.timestamps[0] ?? now;
      const retryAfterMs = Math.max(1_000, oldest + windowMs - now);
      this.buckets.set(key, entry);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
        limit,
      };
    }

    entry.timestamps.push(now);
    this.buckets.set(key, entry);

    // Opportunistic cleanup when map grows large
    if (this.buckets.size > 2000) {
      for (const [k, v] of this.buckets.entries()) {
        if (v.timestamps.length === 0 || v.timestamps[v.timestamps.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return {
      allowed: true,
      remaining: Math.max(0, limit - entry.timestamps.length),
      retryAfterSeconds: 0,
      limit,
    };
  }

  reset() {
    this.buckets.clear();
  }
}

const globalRateStore = globalThis as typeof globalThis & {
  __orbitHausScopedRateStore?: ScopedRateLimitStore;
};

export const defaultScopedRateStore =
  (globalRateStore.__orbitHausScopedRateStore ??= new ScopedRateLimitStore());

export function createScopedRateLimiter(
  category: RateLimitCategory,
  overrides?: Partial<CategoryLimitConfig>,
  store: ScopedRateLimitStore = defaultScopedRateStore,
) {
  const policy: CategoryLimitConfig = {
    ...RATE_LIMIT_POLICIES[category],
    ...(overrides || {}),
  };

  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const userKey = req.user?.uid
      ? `user:${req.user.uid}:${category}`
      : `ip:${req.ip || 'unknown'}:${category}`;

    const userResult = store.checkAndConsume(userKey, policy.maxPerUser, policy.windowMs, now);
    if (!userResult.allowed) {
      res.setHeader('Retry-After', String(userResult.retryAfterSeconds));
      res.setHeader('RateLimit-Limit', String(userResult.limit));
      res.setHeader('RateLimit-Remaining', '0');
      res.setHeader('RateLimit-Reset', String(userResult.retryAfterSeconds));
      res.status(429).json({
        error: `User rate limit exceeded for ${policy.label}. Please retry in ${userResult.retryAfterSeconds}s.`,
        scope: 'user',
        category,
        retryAfterSeconds: userResult.retryAfterSeconds,
      });
      return;
    }

    const businessId = req.verifiedBusinessId || extractBusinessId(req);
    if (businessId) {
      const bizKey = `biz:${businessId}:${category}`;
      const bizResult = store.checkAndConsume(
        bizKey,
        policy.maxPerBusiness,
        policy.windowMs,
        now,
      );
      if (!bizResult.allowed) {
        res.setHeader('Retry-After', String(bizResult.retryAfterSeconds));
        res.setHeader('RateLimit-Limit', String(bizResult.limit));
        res.setHeader('RateLimit-Remaining', '0');
        res.setHeader('RateLimit-Reset', String(bizResult.retryAfterSeconds));
        res.status(429).json({
          error: `Client project rate limit exceeded for ${policy.label}. Please retry in ${bizResult.retryAfterSeconds}s.`,
          scope: 'client_project',
          category,
          retryAfterSeconds: bizResult.retryAfterSeconds,
        });
        return;
      }

      res.setHeader('RateLimit-Limit', String(Math.min(userResult.limit, bizResult.limit)));
      res.setHeader(
        'RateLimit-Remaining',
        String(Math.min(userResult.remaining, bizResult.remaining)),
      );
    } else {
      res.setHeader('RateLimit-Limit', String(userResult.limit));
      res.setHeader('RateLimit-Remaining', String(userResult.remaining));
    }

    next();
  };
}
