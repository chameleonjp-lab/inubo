import { readFileSync } from 'node:fs';
import { build, type Plugin } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';

afterEach(() => vi.unstubAllEnvs());

const fallback = 'https://chameleonjp-lab.github.io/inubo/';

async function buildHtml(fixture?: Plugin): Promise<string> {
  const result = await build({
    logLevel: 'silent',
    plugins: fixture ? [fixture] : [],
    build: { write: false },
  });
  const output = [result].flat().flatMap(bundle => 'output' in bundle ? bundle.output : []);
  const page = output.find(asset => asset.fileName === 'index.html');
  if (page?.type !== 'asset') throw new Error('公開用HTMLがありません。');
  return Buffer.from(page.source).toString('utf8');
}

function canonicals(html: string): string[] {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i)?.[1];
  if (!head) throw new Error('公開用HTMLのheadがありません。');
  return [...head.matchAll(/<link rel="canonical" href="([^"]+)"/gi)].map(match => match[1]);
}

test.each([
  [fallback, fallback],
  ['https://example.test/inubo', 'https://example.test/inubo/'],
])('公開用HTMLは文字コードとタイトルの後にcanonicalを1本だけ置く (%s)', async (provided, url) => {
  vi.stubEnv('VITE_OFFICIAL_URL', provided);
  const html = await buildHtml();
  const charset = html.match(/<meta charset="utf-8"[^>]*>/)?.[0];
  expect(charset).toBeDefined();
  const charsetEnd = html.indexOf(charset!) + charset!.length;
  expect(Buffer.byteLength(html.slice(0, charsetEnd))).toBeLessThanOrEqual(1024);
  expect(charsetEnd).toBeLessThan(html.indexOf('<title>'));
  expect(html.slice(html.indexOf('</title>') + '</title>'.length).trimStart())
    .toMatch(/^<link rel="canonical"/);
  expect(canonicals(html)).toEqual([url]);
  expect(html).toContain(`<meta property="og:url" content="${url}"`);
  expect(html).toContain('<meta name="twitter:card" content="summary_large_image"');
  expect(html).toContain(`<meta name="twitter:image" content="${url}social-card.jpg"`);
  expect(html).toContain(`"url":"${fallback}"`);
}, 15_000);

test('公式URLの指定なしではテンプレートのcanonicalを1本保つ', async () => {
  vi.stubEnv('VITE_OFFICIAL_URL', undefined);
  expect(canonicals(await buildHtml())).toEqual([fallback]);
}, 15_000);

test.each([0, 2])('本番ビルドはテンプレートのcanonicalが%s本なら失敗する', async (count) => {
  vi.stubEnv('VITE_OFFICIAL_URL', fallback);
  const tag = `<link rel="canonical" href="${fallback}">`;
  await expect(buildHtml({
    name: 'canonical-count-fixture',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!html.includes(tag)) throw new Error('試験で置き換える元のリンクがありません。');
        return html.replace(tag, Array.from({ length: count }, () => tag).join('\n'));
      },
    },
  })).rejects.toThrow(/canonical.*\b0\b|canonical.*\b2\b/i);
}, 15_000);

test('共有画像は1200×600のベースラインJPEG', () => {
  const image = readFileSync('public/social-card.jpg');
  // SOF0、8ビット、600行、1200列、3成分。
  const baselineFrame = Buffer.from([0xff, 0xc0, 0, 17, 8, 0x02, 0x58, 0x04, 0xb0, 3]);
  expect(image.includes(baselineFrame)).toBe(true);
});
