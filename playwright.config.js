import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { defineConfig } from '@playwright/test';

if (!process.env.TENNIS_E2E_PORT) {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  process.env.TENNIS_E2E_PORT = String(probe.address().port);
  await new Promise((resolve) => probe.close(resolve));
}
const baseURL = 'http://127.0.0.1:' + process.env.TENNIS_E2E_PORT;
const systemChrome = existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  timeout: 60000,
  expect: { timeout: 10000 },
  reporter: 'list',
  use: {
    baseURL,
    headless: true,
    channel: systemChrome ? 'chrome' : undefined,
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
  webServer: {
    command: 'node server/index.js',
    url: baseURL + '/healthz',
    reuseExistingServer: false,
    env: { PORT: process.env.TENNIS_E2E_PORT, REDIS_URL: '', UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '' },
  },
});
