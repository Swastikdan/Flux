/** The slice of the D1 API this worker uses (kept local: no runtime dependency). */
export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  /** Runs statements in order inside one transaction. */
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  SERVICE_NAME?: string;
  /** Clerk publishable key (pk_live_… / pk_test_…). Enables Clerk sign-in. */
  CLERK_PUBLISHABLE_KEY?: string;
  /** Override the issuer derived from the publishable key (custom domains). */
  CLERK_ISSUER?: string;
  /** Override `${issuer}/.well-known/jwks.json`. */
  CLERK_JWKS_URL?: string;
  /**
   * "true" serves Clerk's API and script from this worker at `/__clerk/*`, so
   * browsers never contact a Clerk domain. Needs `CLERK_SECRET_KEY` (a secret)
   * and a production Clerk instance with the proxy URL set in its dashboard.
   */
  CLERK_PROXY?: string;
  CLERK_SECRET_KEY?: string;
  /** Comma-separated `azp` values accepted on Clerk session tokens. */
  CLERK_AUTHORIZED_PARTIES?: string;
  /**
   * Self-host without Clerk: comma-separated `user:token` pairs (a secret).
   * Each token signs in as its user. Use long random tokens.
   */
  SYNC_TOKENS?: string;
  ALLOWED_ORIGINS?: string;
  RATE_LIMIT?: RateLimiter;
}

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}
