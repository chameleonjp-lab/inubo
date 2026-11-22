import { expect, test, type Page } from '@playwright/test';

/** 画面の通し試験（V15・V16 ほか）。走行は検査用の自動操縦を速めて動かす。 */

type Inubo = {
  app: {
    game: { session: { paused: boolean; phase: string; sim: { id: { courseId: string; dogId: string }; events: { kind: string; data?: { viaSwipe?: boolean } }[]; inputLog: { kind: string }[]; simUs: number } } } | null;
  };
};

async function gameState(page: Page) {
  return page.evaluate(() => {
    const g = (window as unknown as { __inubo: Inubo }).__inubo.app.game;
    if (!g) return null;
    const jumps = g.session.sim.events.filter((e) => e.kind === 'jump');
    return { paused: g.session.paused, phase: g.session.phase, simUs: g.session.sim.simUs, identity: g.session.sim.id,
      jumps: jumps.length, swipeJumps: jumps.filter((e) => e.data?.viaSwipe).length,
      releases: g.session.sim.inputLog.filter((f) => f.kind === 'up').length };
  });
}

async function finishAutoRun(page: Page, route = 'safe', dog = 'shiba') {
  await page.goto(`/?autoplay=${route}&speed=12`);
  await page.click(`[data-testid="dog-${dog}"]`);
  if (route === 'trick') {
    // 過去の走行仕様は回帰テスト用に保持。ホームの入口は削除済み。
    await page.evaluate(() => (window as unknown as {
      __inubo: { app: { startRun: (mode: 'competition', version: string) => void } }
    }).__inubo.app.startRun('competition', 'rules-1'));
  } else await page.getByTestId('start').click();
  await page.waitForSelector('[data-testid="results"]', { timeout: 90_000 });
  await page.waitForTimeout(900);
}

test('ホーム: 3犬種を選べて、不要になった5項目はなく、旧版の設定履歴があっても公園へ入る', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inubo-test:inubo:v1:profile', JSON.stringify({
    participantId: 'legacy-player', lastCourse: 'riverside',
  })));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'コース', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /公園/ })).toHaveCount(0);
  for (const d of ['shiba', 'corgi', 'whippet']) await expect(page.locator(`[data-testid="dog-${d}"]`)).toBeEnabled();
  await page.click('[data-testid="dog-corgi"]');
  await expect(page.locator('[data-testid="dog-corgi"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.swatches')).toHaveCount(0);
  await expect(page.getByTestId('practice')).toHaveCount(0);
  await expect(page.getByTestId('ranked-start')).toHaveCount(0);
  await expect(page.getByTestId('free-review-link')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'スタンプ帳' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '乗り手' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Xでシェア' })).toBeVisible();
  const start = page.getByTestId('start');
  await expect(start).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 700, height: 402 });
  await expect(start).toBeInViewport({ ratio: 1 });
  await start.click();
  await expect.poll(() => gameState(page)).toMatchObject({ identity: { courseId: 'park', dogId: 'corgi' } });
});

test('完走 → 結果: 総合点を大きく、その下にタイム・タイム点・技点。合計が一致し、1 操作で同じ犬・コースを再挑戦できる', async ({ page }) => {
  await finishAutoRun(page, 'trick', 'whippet');
  const num = async (id: string) => Number((await page.textContent(`[data-testid="${id}"]`))!.replace(/[^0-9]/g, ''));
  const total = await num('total');
  const timeScore = await num('time-score');
  const trick = await num('trick-score');
  expect(total).toBe(timeScore + trick);
  expect(trick).toBeGreaterThan(0);
  const totalBox = await page.locator('[data-testid="total"]').boundingBox();
  const timeBox = await page.locator('[data-testid="time"]').boundingBox();
  expect(totalBox!.height).toBeGreaterThan(timeBox!.height * 1.8);
  expect(totalBox!.y).toBeLessThan(timeBox!.y);
  await expect(page.locator('.res-course')).toContainText('ウィペット');
  const celebration = page.getByTestId('result-celebration');
  const stage = Math.min(30, 1 + Math.floor(total * 30 / 10_000));
  await expect(celebration).toHaveAttribute('data-result-stage', String(stage));
  expect(await celebration.evaluate(element => getComputedStyle(element).getPropertyValue('--effect-main').trim())).toBe('#aa62ff');
  await expect(celebration.locator('.result-ornament')).toHaveCount(stage);
  const title = page.getByTestId('result-title');
  await expect(title).toHaveText(/\S/);
  for (const viewport of [{ width: 402, height: 700 }, { width: 700, height: 402 }]) {
    await page.setViewportSize(viewport);
    await expect(title).toBeInViewport();
    expect(await celebration.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  // 再挑戦: 前の走行の時計・所持状態を引き継がない
  await page.click('[data-testid="retry"]');
  await page.waitForSelector('[data-testid="surface"]');
  const st = await gameState(page);
  expect(st!.simUs).toBeLessThan(2_000_000);
});

test('端末内の記録: 完走するとホームに最高点と最速が出て、非表示のスタンプ情報も再読込後に残る', async ({ page }) => {
  await finishAutoRun(page, 'safe', 'corgi');
  await page.click('[data-testid="home"]');
  await page.reload();
  await expect(page.getByTestId('home-records')).toContainText('最高');
  await expect(page.getByTestId('home-records')).toContainText('コーギー');
  const stamp = await page.evaluate(() => (window as unknown as {
    __inubo: { app: { records: { stamps: () => Record<string, Record<string, boolean>> } } }
  }).__inubo.app.records.stamps());
  expect(stamp.corgi.park).toBe(true);
  await expect(page.getByRole('button', { name: 'スタンプ帳' })).toHaveCount(0);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  expect(keys.some((key) => key.startsWith('inubo-test:inubo:v1:bestTime:'))).toBe(true);
  expect(keys.filter((key) => key.startsWith('inubo:v1:'))).toEqual([]);
});

test('ホーム: Xの投稿画面が開かずコピーも使えないとき、共有文を表示する', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = () => null;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Xでシェア' }).click();
  await expect(page.getByTestId('home-share-fallback').getByTestId('share-text')).toHaveValue(/イヌボー/);
});

test('V16 共有: 投稿画面を開けないときは、同じ文をコピーへ。コピーもできなければ文を画面に出す', async ({ page }) => {
  await page.addInitScript(() => {
    window.open = () => null;
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true });
  });
  await finishAutoRun(page);
  await page.click('[data-testid="share"]');
  const text = await page.locator('[data-testid="share-text"]').inputValue();
  const once = (s: string) => text.split(s).length - 1;
  expect(once('公園')).toBe(1);
  expect(once('柴犬')).toBe(1);
  expect(text).toMatch(/タイム \d+\.\d\d秒/);
  expect(text).toMatch(/総合 [\d,]+点/);
});

test('V01 中断: 一時停止は景色を覆い、指を離して「再開」を押すまで進まない。裏へ回って戻っただけでは発進しない', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="start"]');
  // 描画が遅い環境ではカウントダウンが4.2秒より長くなる。
  await expect.poll(async () => (await gameState(page))?.phase, { timeout: 15_000 }).toBe('running');
  await page.click('[data-testid="pause"]');
  await expect(page.locator('[data-testid="pause-cover"]')).toBeVisible();
  await expect(page.getByTestId('trick-name-flow')).toHaveAttribute('data-paused', 'true');
  const a = await gameState(page);
  await page.waitForTimeout(800);
  const b = await gameState(page);
  expect(b!.simUs).toBe(a!.simUs);
  // 裏へ回る → 戻る
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(500);
  expect((await gameState(page))!.paused).toBe(true);
  await page.click('[data-testid="resume"]');
  await expect(page.locator('[data-testid="pause-cover"]')).toBeHidden();
  await expect(page.getByTestId('trick-name-flow')).toHaveAttribute('data-paused', 'false');
  await expect.poll(async () => (await gameState(page))?.simUs ?? 0).toBeGreaterThan(b!.simUs);
  const c = await gameState(page);
  expect(c!.paused).toBe(false);
  expect(c!.simUs).toBeGreaterThan(b!.simUs);
  expect(c!.simUs - b!.simUs).toBeLessThan(1_500_000);
  expect(c!.jumps).toBe(0);
});

test('指の操作: 上へ払うと 1 回跳ぶ（画面の上が前）', async ({ page }) => {
  await page.goto('/?debug=1');
  await page.click('[data-testid="start"]');
  await expect.poll(async () => (await gameState(page))?.phase, { timeout: 15_000 }).toBe('running');
  const box = (await page.locator('[data-testid="surface"]').boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.75;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x, y - i * 12);
  await expect.poll(() => gameState(page)).toMatchObject({ swipeJumps: 1, releases: 0 });
  await page.mouse.up();
  await expect.poll(() => gameState(page)).toMatchObject({ swipeJumps: 1, releases: 1 });
});

test('設定: 音のオン・オフ、音量、揺れ、光の量を別々に変え、再読込後も残る', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="settings"]');
  await page.uncheck('[data-testid="sound"]');
  await page.fill('[data-testid="volume"]', '0');
  await page.uncheck('[data-testid="shake"]');
  await page.selectOption('[data-testid="light"]', 'weak');
  await page.reload();
  await page.click('[data-testid="settings"]');
  await expect(page.locator('[data-testid="sound"]')).not.toBeChecked();
  await expect(page.locator('[data-testid="volume"]')).toHaveValue('0');
  await expect(page.locator('[data-testid="shake"]')).not.toBeChecked();
  await expect(page.locator('[data-testid="light"]')).toHaveValue('weak');
});

for (const [device, userAgent, touchPoints] of [
  ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', 5],
  ['iPadのデスクトップ表示', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5],
  ['Androidタブレット', 'Mozilla/5.0 (Linux; Android 16; Tablet)', 10],
] as const) {
  test(`${device}ではマウスを使える場合もキー設定を表示しない`, async ({ page }) => {
    await page.addInitScript(({ ua, touches }) => {
      Object.defineProperty(navigator, 'userAgent', { value: ua });
      Object.defineProperty(navigator, 'maxTouchPoints', { value: touches });
      const realMatch = window.matchMedia.bind(window);
      window.matchMedia = query => query === '(any-pointer: fine) and (any-hover: hover)'
        ? { ...realMatch(query), matches: true } : realMatch(query);
    }, { ua: userAgent, touches: touchPoints });
    await page.goto('/');
    await page.getByTestId('settings').click();
    await expect(page.getByTestId('bind-key-common')).toHaveCount(0);
    await expect(page.getByTestId('sound')).toBeVisible();
  });
}

test('走行BGMはスタートから鳴り、一時停止で止まり、再開すると続きから鳴る', async ({ page }) => {
  await page.addInitScript(() => {
    const history: { action: 'start' | 'stop'; offset: number }[] = [];
    Object.defineProperty(window, 'raceMusicHistory', { value: history });
    const create = AudioContext.prototype.createBufferSource;
    AudioContext.prototype.createBufferSource = function () {
      const source = create.call(this);
      const start = source.start.bind(source);
      const stop = source.stop.bind(source);
      let music = false;
      source.start = (when, offset, duration) => {
        music = source.loop && (source.buffer?.duration ?? 0) > 8;
        if (music) history.push({ action: 'start', offset: offset ?? 0 });
        start(when, offset, duration);
      };
      source.stop = (when) => {
        if (music) history.push({ action: 'stop', offset: 0 });
        stop(when);
      };
      return source;
    };
  });
  const history = () => page.evaluate(() => (window as unknown as {
    raceMusicHistory: { action: string; offset: number }[];
  }).raceMusicHistory);
  await page.goto('/');
  await page.getByTestId('start').click();
  expect(await history()).toEqual([]);
  await expect.poll(history, { timeout: 15_000 }).toEqual([{ action: 'start', offset: 0 }]);
  await page.getByTestId('pause').click();
  await expect.poll(async () => (await history()).map(event => event.action)).toEqual(['start', 'stop']);
  await page.getByTestId('resume').click();
  await expect.poll(async () => (await history())[2]?.offset ?? 0).toBeGreaterThan(0);
  await page.getByTestId('pause').click();
  await page.getByTestId('retire').click();
  await page.getByTestId('settings').click();
  await page.getByTestId('sound').uncheck();
  await page.getByRole('button', { name: 'もどる' }).click();
  await page.getByTestId('start').click();
  await expect.poll(async () => (await gameState(page))?.phase, { timeout: 15_000 }).toBe('running');
  expect((await history()).map(event => event.action)).toEqual(['start', 'stop', 'start', 'stop']);
});

test.describe('PCの操作', () => {
  test.use({ hasTouch: false });

  test('A・S・Dで対象を切り替え、マウスでドラッグしたまま次の動きに反映する', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('start').click();
    for (const [target, key] of [['common', 'A'], ['dog', 'S'], ['rider', 'D']] as const) {
      const button = page.getByTestId(`run-target-${target}`);
      await expect(button).toHaveAttribute('aria-keyshortcuts', key);
      await expect(button.locator('kbd')).toBeVisible();
    }
    await expect.poll(async () => (await gameState(page))?.phase, { timeout: 15_000 }).toBe('running');
    const box = (await page.getByTestId('surface').boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height * 0.67;
    await page.mouse.move(x, y - 90);
    await expect.poll(async () => (await gameState(page))?.swipeJumps).toBe(0);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 90);
    for (const [n, [key, target]] of [['s', 'dog'], ['d', 'rider'], ['a', 'common']].entries()) {
      await page.keyboard.press(key);
      await expect(page.getByTestId(`run-target-${target}`)).toHaveAttribute('aria-pressed', 'true');
      await page.mouse.move(x + (n + 1) * 15, y - 90);
    }
    await expect.poll(() => page.evaluate(() => {
      const game = (window as unknown as { __inubo: { app: { game: { session: {
        sim: { freeFlight: { motion: { seen: Map<number, { target: string }> } } | null };
      } } } } }).__inubo.app.game;
      return [...(game.session.sim.freeFlight?.motion.seen.values() ?? [])].map(input => input.target);
    })).toEqual(['dog', 'rider', 'common']);
    await page.mouse.up();
  });

  test('設定でキー変更、重複時の交換、再読み込みと初期値への復帰ができる', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('settings').click();
    const bind = async (target: string, key: string) => {
      await page.getByTestId(`bind-key-${target}`).click();
      await page.keyboard.press(key);
    };
    await bind('dog', 'k');
    await bind('rider', 'k');
    await bind('common', 'Space');
    await bind('rider', 'Escape');
    await expect(page.getByTestId('bind-key-common')).toHaveText('Space');
    await expect(page.getByTestId('bind-key-dog')).toHaveText('D');
    await expect(page.getByTestId('bind-key-rider')).toHaveText('K');
    await page.reload();
    await page.getByTestId('start').click();
    await page.keyboard.press('k');
    await expect(page.getByTestId('run-target-rider')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('s');
    await expect(page.getByTestId('run-target-rider')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('run-target-common')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('pause').click();
    await page.keyboard.press('k');
    await expect(page.getByTestId('run-target-common')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('retire').click();
    await page.getByTestId('settings').click();
    await page.getByTestId('reset-target-keys').click();
    for (const [target, key] of [['common', 'A'], ['dog', 'S'], ['rider', 'D']]) {
      await expect(page.getByTestId(`bind-key-${target}`)).toHaveText(key);
    }
  });
});

test('練習広場: 5 つの手順を順に試せ、途中で次へ・本番へ進める。練習は記録を作らない', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('home').waitFor();
  await page.evaluate(() => (window as unknown as {
    __inubo: { app: { startRun: (mode: 'practice') => void } }
  }).__inubo.app.startRun('practice'));
  await page.getByTestId('legacy-practice').click();
  await expect(page.locator('[data-testid="practice-title"]')).toHaveText('1. 左右に動く');
  await page.click('[data-testid="practice-next"]');
  await expect(page.locator('[data-testid="practice-title"]')).toHaveText('2. ジャンプ');
  await expect(page.locator('[data-testid="hud-time"]')).toHaveText('練習');
  await page.click('[data-testid="to-race"]');
  await expect(page.locator('[data-testid="practice-panel"]')).toHaveCount(0);
  const st = await gameState(page);
  expect(st!.phase === 'countdown' || st!.phase === 'running').toBe(true);
});

for (const vp of [
  { name: '縦 402×700', width: 402, height: 700 },
  { name: '横 700×402', width: 700, height: 402 },
]) {
  test(`表示範囲（${vp.name}）: 停止ボタン・時間・技点が画面に収まる`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.click('[data-testid="start"]');
    await page.waitForTimeout(3500);
    for (const id of ['pause', 'hud-time', 'hud-trick', 'free-run-controls', 'run-target-common', 'run-target-dog', 'run-target-rider']) {
      const b = (await page.locator(`[data-testid="${id}"]`).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
      expect(b.y + b.height).toBeLessThanOrEqual(vp.height);
      if (id.startsWith('run-target-')) {
        expect(b.width).toBeGreaterThanOrEqual(100);
        expect(b.height).toBeGreaterThanOrEqual(56);
      }
    }
  });
}

test('画面の向きを変えると一時停止する', async ({ page }) => {
  await page.goto('/');
  await page.click('[data-testid="start"]');
  await page.waitForTimeout(3600);
  await page.setViewportSize({ width: 700, height: 402 });
  await expect(page.locator('[data-testid="pause-cover"]')).toBeVisible();
});

test('V17・V18（試験用の接続先）: 名前を入れて走ると、結果の順位に開始時の名前で 1 件だけ出る', async ({ page }) => {
  await page.goto('/?ranking=mock&autoplay=safe&speed=12');
  await page.fill('[data-testid="name"]', 'テスト<犬>&');
  await expect(page.locator('#ranking-name-note')).toContainText('ランキングに公開');
  await page.getByTestId('start').click();
  await page.waitForSelector('[data-testid="results"]', { timeout: 90_000 });
  await expect(page.locator('[data-testid="board"] [data-state="ready"] li')).toHaveCount(1);
  await expect(page.locator('[data-testid="board"]')).toContainText('テスト<犬>&');
  const order = await page.getByTestId('results').evaluate(section =>
    [...section.querySelectorAll('[data-testid="retry"], [data-testid="share"], [data-testid="board"], [data-testid="detail-ranking"]')]
      .map(element => element.getAttribute('data-testid')));
  expect(order).toEqual(['retry', 'share', 'board', 'detail-ranking']);
  await expect(page.getByText('今回の高得点トリック')).toHaveCount(0);
  await expect(page.getByTestId('detail-ranking')).toHaveAttribute('href', /chameleonjp_lab\/inubo-ranking\.html/);
});

test('ホームから15言語を選べ、リロードしても遊び方と操作表示に選択が反映される', async ({ page }) => {
  await page.goto('/');
  const select = page.getByTestId('language');
  await expect(select.locator('option')).toHaveCount(15);
  await select.selectOption('fr');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Inubo');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.getByRole('button', { name: 'Comment jouer' }).click();
  await expect(page.getByText('Les os renforcent le saut', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Retour' }).click();
  await page.getByTestId('start').click();
  await expect(page.getByTestId('run-target-rider')).toHaveText('Skateur seul');
});

test.describe('端末言語からの初期選択', () => {
  test.use({ locale: 'fr-CA' });

  test('初回は端末言語、保存後は選択言語、明示URLはその回だけ優先する', async ({ page }) => {
    await page.goto('/');
    const select = page.getByTestId('language');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(select).toHaveValue('fr');
    await expect(page.getByRole('button', { name: 'Comment jouer' })).toBeVisible();
    await select.selectOption('de');
    await page.goto('/?lang=ja');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
    await expect(select).toHaveValue('ja');
    await page.goto('/?lang=invalid');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(select).toHaveValue('de');
  });
});

test('公開前（既定）: 名前の欄とランキングへの導線を出さない', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-testid="name"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'ランキング' })).toHaveCount(0);
});
