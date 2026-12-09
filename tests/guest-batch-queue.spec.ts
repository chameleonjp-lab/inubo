import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';

const run = promisify(execFile);

test('anonymous receipt queue keeps original IDs across tabs and a lost reply', async () => {
  const script = fileURLToPath(new URL('../scripts/test-guest-queue-browser.mjs', import.meta.url));
  const { stdout } = await run(process.execPath, [script], {
    timeout: 30_000,
    env: {
      ...process.env,
      CHROMIUM_PATH: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ?? process.env.CHROMIUM_PATH,
    },
  });
  expect(stdout).toContain('two tabs, reload, lost response, exact replay, JST split and aggregate 2 proved');
});
