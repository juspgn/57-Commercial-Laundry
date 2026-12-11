// Start-up configuration: the committed template must work as-is, and unsafe combinations
// must stop the server instead of running half-configured.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';

const template = parseEnv(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'));

describe('UT-C01 environment configuration', () => {
  it('accepts backend/.env.example as copied (blank optional values count as "not set")', () => {
    const cfg = loadConfig(template);
    expect(cfg.AUTH_MODE).toBe('supabase');
    expect(cfg.SUPABASE_JWT_SECRET).toBeUndefined(); // blank → verify with JWKS
    expect(cfg.DEMO_JWT_SECRET.length).toBeGreaterThanOrEqual(32); // blank → default
    expect(cfg.PUSH_ENABLED).toBe(false);
    expect(cfg.corsOrigins).toEqual(['http://localhost:8081', 'http://localhost:19006']);
  });

  it('refuses demo sign-in in production', () => {
    expect(() => loadConfig({ ...template, NODE_ENV: 'production', AUTH_MODE: 'demo' })).toThrow(/not allowed/);
  });

  it('requires SUPABASE_URL for real Supabase tokens and rejects malformed values', () => {
    expect(() => loadConfig({ AUTH_MODE: 'supabase' })).toThrow(/SUPABASE_URL is required/);
    expect(() => loadConfig({ ...template, PORT: 'eighty' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...template, SUPABASE_JWT_SECRET: 'too-short' })).toThrow(/SUPABASE_JWT_SECRET/);
  });
});
