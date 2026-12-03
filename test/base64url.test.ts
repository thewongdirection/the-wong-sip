import { base64UrlToBytes, base64UrlToJson } from '../src/server/base64url';

describe('base64url', () => {
  it('decodes unpadded base64url', () => {
    expect(new TextDecoder().decode(base64UrlToBytes('aGk_'))).toBe('hi?');
    expect(base64UrlToJson('eyJhIjoxfQ')).toEqual({ a: 1 });
  });

  it('rejects characters outside the base64url alphabet', () => {
    expect(() => base64UrlToBytes('a+b/')).toThrow(/Invalid base64url/);
  });
});
