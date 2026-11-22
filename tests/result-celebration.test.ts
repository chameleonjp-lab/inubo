import { expect, test } from 'vitest';
import { LANGUAGES, setLanguage, t } from '../src/ui/i18n';
import { messages } from '../src/ui/locale-messages';
import { resultCelebration } from '../src/ui/result-celebration';

test('0〜10,000点を30段階に分け、各段階で2種類の称号を使う', () => {
  const stages = new Map<number, Set<string>>();
  for (let total = 0; total <= 10_000; total++) {
    const result = resultCelebration(total);
    const stage = Math.min(30, 1 + Math.floor(total * 30 / 10_000));
    expect(result.stage).toBe(stage);
    expect(result.band).toBe(Math.ceil(stage / 5));
    expect(result.ornaments).toBe(stage);
    const titles = stages.get(stage) ?? new Set<string>();
    titles.add(result.title);
    stages.set(stage, titles);
  }
  expect(stages.size).toBe(30);
  expect([...stages.values()].map(titles => titles.size)).toEqual(Array(30).fill(2));
  expect(new Set([...stages.values()].flatMap(titles => [...titles])).size).toBe(60);
  expect(resultCelebration(166).title).toBe('公園のはじめの一歩');
  expect(resultCelebration(167).title).toBe('のんびり散歩隊');
  expect(resultCelebration(10_000).title).toBe('イヌボー・公園の大伝説');
});

test('60称号の選定は維持し、15言語で各段階の2つの訳を区別する', () => {
  const keys = Array.from({ length: 60 }, (_, index) => resultCelebration(Math.ceil(index * 10_000 / 60)).title);
  const rows = messages.trim().split('\n').map(row => row.split('|'));
  try {
    expect(LANGUAGES).toHaveLength(15);
    for (const key of keys) {
      const matches = rows.filter(row => row[0] === key);
      expect(matches, key).toHaveLength(1);
      expect(matches[0], key).toHaveLength(15);
    }
    for (const [id] of LANGUAGES) {
      setLanguage(id);
      const titles = keys.map(key => t(key));
      expect(new Set(titles).size, id).toBe(60);
      for (const [index, title] of titles.entries()) {
        expect(title.trim().length, id).toBeGreaterThan(0);
        expect([...title].length, id).toBeLessThanOrEqual(48);
        if (id === 'ja') expect(title).toBe(keys[index]);
        else expect(title, id).not.toBe(keys[index]);
      }
      expect(t('Unknown test label')).toBe('Unknown test label');
    }
    setLanguage('en');
    expect(t(resultCelebration(166).title)).toBe('First Steps in the Park');
    expect(t(resultCelebration(167).title)).toBe('The Stroll Squad');
    expect(t(resultCelebration(10_000).title)).toBe('Inubo, Great Legend of the Park');
  } finally {
    setLanguage('ja');
  }
});
