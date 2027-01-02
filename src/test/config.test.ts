import { describe, expect, it } from 'vitest';
import { ConfigError, isAllowedListenHost, parseConfig, parseStartArgs } from '../config.js';
import { DEFAULT_SYSTEM_HEADER } from '../constants.js';
import { goldenConfig, readFixture, TEST_ENV } from './helpers.js';

const base = () => readFixture<Record<string, unknown>>('golden/config.json');

describe('config', () => {
  it('loads the golden config and applies defaults', () => {
    const config = goldenConfig();
    expect(config.systemHeader).toBe(DEFAULT_SYSTEM_HEADER);
    expect(config.adjustments).toBe('report');
    expect(config.concurrency.maxActive).toBe(2);
    expect(config.timeouts).toEqual({ streamIdleMs: 90_000, deadlineMs: 600_000 });
    expect(config.limits.bodyBytes).toBe(10 * 1024 * 1024);
    expect(config.debug.captureBodies).toBe(false);
    expect(config.secrets.apiKey).toBe(TEST_ENV.FORKLINE_API_KEY);
  });

  it('leaves the own entrypoint label off; only --own-label turns it on, and unknown arguments stop startup (EL-1)', () => {
    expect(goldenConfig().ownLabel).toBe(false);
    expect(parseStartArgs([])).toEqual({ ownLabel: false, manualDynamicCache: false, shortHistoryCache: false, keepAllThinking: false });
    expect(parseStartArgs(['--own-label'])).toEqual({ ownLabel: true, manualDynamicCache: false, shortHistoryCache: false, keepAllThinking: false });
    expect(() => parseStartArgs(['--own-lable'])).toThrow(ConfigError);
    expect(() => parseStartArgs(['--own-label', 'extra'])).toThrow(/Unknown start argument: extra/);
  });

  it('splits the cache automatically unless --manual-dynamic-cache is given, with or without the other flag', () => {
    expect(goldenConfig().manualDynamicCache).toBe(false);
    expect(parseStartArgs(['--manual-dynamic-cache'])).toEqual({ ownLabel: false, manualDynamicCache: true, shortHistoryCache: false, keepAllThinking: false });
    expect(parseStartArgs(['--manual-dynamic-cache', '--own-label'])).toEqual({ ownLabel: true, manualDynamicCache: true, shortHistoryCache: false, keepAllThinking: false });
  });

  it('keeps the thinking of tool steps alone unless --keep-all-thinking is given', () => {
    expect(goldenConfig().keepAllThinking).toBe(false);
    expect(parseStartArgs(['--keep-all-thinking'])).toEqual({ ownLabel: false, manualDynamicCache: false, shortHistoryCache: false, keepAllThinking: true });
  });

  it('keeps the chat cached for an hour unless --short-history-cache is given', () => {
    expect(goldenConfig().shortHistoryCache).toBe(false);
    expect(parseStartArgs(['--short-history-cache'])).toEqual({ ownLabel: false, manualDynamicCache: false, shortHistoryCache: true, keepAllThinking: false });
  });

  it('still loads a config file with the settings that are no longer used', () => {
    const raw = base();
    const models = (raw.models as Record<string, unknown>[]).map((model) => ({ ...model, marketingName: 'X', knowledgeCutoff: 'June 2026' }));
    const old = { ...raw, models, retention: { forkTtlMinutes: 60, headTtlDays: 7, sweepIntervalMinutes: 10 } };
    expect(parseConfig(old, TEST_ENV).models).toHaveLength(models.length);
  });

  it('expands ~ in paths', () => {
    const raw = { ...base(), paths: { workDir: '~/a', configDir: '/b' } };
    expect(parseConfig(raw, TEST_ENV).paths.workDir).not.toContain('~');
  });

  it.each([
    ['unknown key', { extra: true }],
    ['bad enum', { adjustments: 'maybe' }],
    ['default model not listed', { defaultModel: 'nope' }],
    ['no models', { models: [] }],
    ['wildcard host', { listen: { host: '0.0.0.0', port: 8800 } }],
    ['public host', { listen: { host: '8.8.8.8', port: 8800 } }],
    ['bad port', { listen: { host: '127.0.0.1', port: 70000 } }],
  ])('rejects %s', (_name, patch) => {
    expect(() => parseConfig({ ...base(), ...patch }, TEST_ENV)).toThrow(ConfigError);
  });

  it('rejects missing or short secrets', () => {
    expect(() => parseConfig(base(), {})).toThrow(/FORKLINE_API_KEY/);
    expect(() => parseConfig(base(), { ...TEST_ENV, FORKLINE_API_KEY: 'short' })).toThrow(ConfigError);
    expect(() => parseConfig(base(), { FORKLINE_API_KEY: TEST_ENV.FORKLINE_API_KEY })).toThrow(/FORKLINE_CLAUDE_TOKEN/);
  });

  it('allows only loopback and Tailscale listen hosts', () => {
    expect(isAllowedListenHost('127.0.0.1')).toBe(true);
    expect(isAllowedListenHost('100.100.100.100')).toBe(true);
    expect(isAllowedListenHost('100.63.0.1')).toBe(false);
    expect(isAllowedListenHost('100.128.0.1')).toBe(false);
    expect(isAllowedListenHost('::')).toBe(false);
  });
});
