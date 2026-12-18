import { FREE_RULES_VERSION } from './src/game/rules';
import { defineConfig } from 'vitest/config';
import { execFileSync } from 'node:child_process';
import type { Plugin } from 'vite';

const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const buildId = process.env.INUBO_BUILD_ID ?? 'local';
const officialUrl = process.env.VITE_OFFICIAL_URL?.trim();

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function replaceCanonical(html: string, url: string, tags: string[]): string {
  // Scan actual tags, not examples in comments, raw text or quoted attributes.
  const markup = /<!--[\s\S]*?-->|<(script|style|title|template|noscript)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<\/?[a-z][\w:-]*(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  const attribute = /\s+([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  const links: { tag: string; offset: number; attrs: RegExpExecArray[] }[] = [];
  let inHead = false;
  for (const match of html.matchAll(markup)) {
    const tag = match[0];
    if (/^<head(?=[\s>])/i.test(tag)) inHead = true;
    if (/^<\/head\s*>/i.test(tag)) break;
    if (!inHead || !/^<link(?=[\s/>])/i.test(tag)) continue;
    const attrs = [...tag.matchAll(attribute)];
    const rel = attrs.find(attr => attr[1].toLowerCase() === 'rel');
    if ((rel?.[2] ?? rel?.[3] ?? rel?.[4] ?? '').toLowerCase().split(/\s+/).includes('canonical')) {
      links.push({ tag, offset: match.index, attrs });
    }
  }
  if (links.length !== 1) {
    throw new Error(`Expected exactly one canonical link in <head>, found ${links.length}`);
  }
  const { tag, offset, attrs } = links[0];
  const hrefs = attrs.filter(attr => attr[1].toLowerCase() === 'href');
  if (hrefs.length !== 1) throw new Error('Expected one href on the canonical link');
  const href = hrefs[0];
  const whitespace = href[0].match(/^\s+/)?.[0] ?? ' ';
  const updated = `${tag.slice(0, href.index)}${whitespace}href="${escapeAttribute(url)}"${tag.slice(href.index + href[0].length)}`;
  return `${html.slice(0, offset)}${updated}\n${tags.join('\n')}${html.slice(offset + tag.length)}`;
}

function socialCard(publicUrl: string): Plugin {
  const url = new URL(publicUrl.endsWith('/') ? publicUrl : `${publicUrl}/`).href;
  const image = new URL('social-card.jpg', url).href;
  const title = 'イヌボー';
  const description = '犬に乗ってコースを駆け抜け、ジャンプと空中トリックでハイスコアを狙うブラウザゲーム。';
  const imageAlt = 'イヌボーのロゴと、犬の背に乗ったプレイヤーが公園のジャンプ台から飛び上がる場面。';
  const openGraph = {
    'og:type': 'website',
    'og:locale': 'ja_JP',
    'og:url': url,
    'og:title': title,
    'og:description': description,
    'og:image': image,
    'og:image:type': 'image/jpeg',
    'og:image:width': '1200',
    'og:image:height': '600',
    'og:image:alt': imageAlt,
  };
  const twitter = {
    'twitter:card': 'summary_large_image',
    'twitter:site': '@Chameleonjp26',
    'twitter:title': title,
    'twitter:description': description,
    'twitter:image': image,
    'twitter:image:alt': imageAlt,
  };
  const tags = [
    ...Object.entries(openGraph).map(([property, content]) =>
      `    <meta property="${property}" content="${escapeAttribute(content)}" />`),
    ...Object.entries(twitter).map(([name, content]) =>
      `    <meta name="${name}" content="${escapeAttribute(content)}" />`),
  ];

  return {
    name: 'social-card',
    apply: 'build',
    transformIndexHtml(html) {
      return replaceCanonical(html, url, tags);
    },
  };
}

// base を相対にして、サブパス（例: https://example.com/inubo/）に置いても素材を読み込めるようにする。
export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __FREE_SOURCE__: JSON.stringify(sourceCommit),
    __FREE_BUILD__: JSON.stringify(buildId),
  },
  plugins: [
    mode === 'production' && officialUrl ? socialCard(officialUrl) : false,
    mode === 'review' && { name: 'review-info', generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'review-info.json', source: JSON.stringify({ sourceCommit, buildId, rulesVersion: FREE_RULES_VERSION, stage: 'interaction' }, null, 2) });
    } },
  ],
  build: {
    target: 'es2022',
    outDir: mode === 'review' ? 'dist-review' : mode === 'e2e' ? 'dist-e2e' : 'dist',
    sourcemap: false,
    // 大半は Three.js。1つのファイルで配信する。
    chunkSizeWarningLimit: 900,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
}));
