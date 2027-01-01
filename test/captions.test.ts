import { CaptionLog, PAUSE_MS } from '../src/web/captions';

describe('CaptionLog', () => {
  it('joins words into one caption per speaker, even when both talk at once', () => {
    const log = new CaptionLog();
    log.add('you', 'original', 'Good ', 0);
    log.add('them', 'original', 'はい', 50);
    log.add('you', 'original', 'morning', 100);
    log.add('you', 'translation', 'おはよう', 900);
    expect(log.captions).toMatchObject([
      { speaker: 'you', original: 'Good morning', translation: 'おはよう' },
      { speaker: 'them', original: 'はい', translation: '' },
    ]);
  });

  it('starts a new caption after a pause', () => {
    const log = new CaptionLog();
    log.add('you', 'original', 'One', 0);
    log.add('you', 'original', 'Two', PAUSE_MS + 1);
    expect(log.captions.map((caption) => caption.original)).toEqual(['One', 'Two']);
  });
});
