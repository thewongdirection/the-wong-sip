import { normalizeTeamDomain, parseEmailList, readConfig } from '../src/server/config';

describe('parseEmailList', () => {
  it('trims, lower-cases and drops blanks', () => {
    expect([...parseEmailList(' A@x.com, ,b@Y.com ,')]).toEqual(['a@x.com', 'b@y.com']);
  });

  it('handles undefined', () => {
    expect(parseEmailList(undefined).size).toBe(0);
  });
});

describe('readConfig', () => {
  const full = {
    TELNYX_API_KEY: ' key ',
    TELNYX_CREDENTIAL_ID: 'cred',
    CF_ACCESS_TEAM_DOMAIN: 'Team.CloudflareAccess.com',
    CF_ACCESS_AUD: 'aud',
    ALLOWED_EMAILS: 'me@example.com',
  };

  it('returns trimmed config with a lower-cased team domain', () => {
    const result = readConfig(full);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.telnyxApiKey).toBe('key');
    expect(result.config.accessTeamDomain).toBe('team.cloudflareaccess.com');
    expect([...result.config.allowedEmails]).toEqual(['me@example.com']);
  });

  it('lists every missing or blank variable by name', () => {
    const result = readConfig({ TELNYX_API_KEY: '   ', ALLOWED_EMAILS: ' , ' });
    expect(result).toEqual({
      ok: false,
      missing: ['TELNYX_API_KEY', 'TELNYX_CREDENTIAL_ID', 'CF_ACCESS_TEAM_DOMAIN', 'CF_ACCESS_AUD', 'ALLOWED_EMAILS'],
    });
  });

  it.each(['https://team.cloudflareaccess.com/', ' team.cloudflareaccess.com// '])('normalizes team domain %j', (domain) => {
    const result = readConfig({ ...full, CF_ACCESS_TEAM_DOMAIN: domain });
    expect(result.ok && result.config.accessTeamDomain).toBe('team.cloudflareaccess.com');
  });

  it.each(['attacker.example.com', 'team.cloudflareaccess.com.evil.com', 'http://team.cloudflareaccess.com', 'a/b.cloudflareaccess.com'])(
    'rejects team domain %j',
    (domain) => {
      const result = readConfig({ ...full, CF_ACCESS_TEAM_DOMAIN: domain });
      expect(result.ok).toBe(false);
      expect(!result.ok && result.missing.join()).toContain('CF_ACCESS_TEAM_DOMAIN');
    },
  );
});

describe('readConfig caller number', () => {
  const full = {
    TELNYX_API_KEY: 'key',
    TELNYX_CREDENTIAL_ID: 'cred',
    CF_ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com',
    CF_ACCESS_AUD: 'aud',
    ALLOWED_EMAILS: 'me@example.com',
  };

  it('is optional', () => {
    const result = readConfig(full);
    expect(result.ok && result.config.callerNumber).toBeUndefined();
    const blank = readConfig({ ...full, TELNYX_CALLER_NUMBER: '  ' });
    expect(blank.ok && blank.config.callerNumber).toBeUndefined();
  });

  it.each([' +65 3123 4567 ', '+65-3123-4567', '0065 3123 4567'])('accepts %j as +6531234567', (value) => {
    const result = readConfig({ ...full, TELNYX_CALLER_NUMBER: value });
    expect(result.ok && result.config.callerNumber).toBe('+6531234567');
  });

  it.each(['6531234567', '+0123456789', '+65 31', 'my number'])('rejects %j', (value) => {
    const result = readConfig({ ...full, TELNYX_CALLER_NUMBER: value });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.missing.join()).toContain('TELNYX_CALLER_NUMBER');
  });
});

describe('normalizeTeamDomain', () => {
  it('strips the scheme and trailing slashes and lower-cases', () => {
    expect(normalizeTeamDomain(' HTTPS://Team.CloudflareAccess.com/ ')).toBe('team.cloudflareaccess.com');
  });
});
