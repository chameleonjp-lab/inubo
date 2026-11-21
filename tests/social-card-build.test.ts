import { readFileSync } from 'node:fs';
import { build } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

test('公開用HTMLは文字コードとタイトルの後に共有設定を置く', async () => {
  const url = 'https://chameleonjp-lab.github.io/inubo/';
  vi.stubEnv('VITE_OFFICIAL_URL', url);
  const result = await build({ logLevel: 'silent', build: { write: false } });
  const output = [result].flat().flatMap(bundle => 'output' in bundle ? bundle.output : []);
  const page = output.find(asset => asset.fileName === 'index.html');
  if (page?.type !== 'asset') throw new Error('公開用HTMLがありません。');

  const html = Buffer.from(page.source).toString('utf8');
  const charset = html.match(/<meta charset="utf-8"[^>]*>/)?.[0];
  expect(charset).toBeDefined();
  const charsetEnd = html.indexOf(charset!) + charset!.length;
  expect(Buffer.byteLength(html.slice(0, charsetEnd))).toBeLessThanOrEqual(1024);
  expect(charsetEnd).toBeLessThan(html.indexOf('<title>'));
  expect(html.slice(html.indexOf('</title>') + '</title>'.length).trimStart())
    .toMatch(/^<link rel="canonical"/);
  expect(html).toContain(`<link rel="canonical" href="${url}"`);
  expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
  expect(html).toContain(`<meta name="twitter:image" content="${url}social-card.jpg"`);
}, 15_000);

test('共有画像は1200×600のベースラインJPEG', () => {
  const image = readFileSync('public/social-card.jpg');
  // SOF0、8ビット、600行、1200列、3成分。
  const baselineFrame = Buffer.from([0xff, 0xc0, 0, 17, 8, 0x02, 0x58, 0x04, 0xb0, 3]);
  expect(image.includes(baselineFrame)).toBe(true);
});
