import { defineConfig } from '@playwright/test';

/**
 * 画面の一連の流れを確かめる通し試験。専用の dist-e2e を配信する。
 * 端末の操作感と聞こえ方の合否は、ここではなく iPhone 17 Pro の Safari で取る（docs/acceptance-record.md）。
 */
export default defineConfig({
  testDir: 'tests',
  testMatch: /.*\.spec\.ts$/,
  testIgnore: /free-review\.spec\.ts$/,
  timeout: 120_000,
  // GitHub Actions splits individual tests across runners. Each runner uses one browser at a time.
  fullyParallel: true,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 402, height: 700 },
    hasTouch: true,
    // Existing Japanese copy assertions use a Japanese browser; locale tests override this.
    locale: 'ja-JP',
    trace: 'off',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'npm run build:e2e && npx vite preview --mode e2e --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
