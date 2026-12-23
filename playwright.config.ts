import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const hasEdge =
  !process.env.CI &&
  process.platform === 'win32' &&
  existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe');

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: 'http://localhost:4173/garden-planner/',
    trace: 'on-first-retry',
    ...(hasEdge ? { channel: 'msedge' } : {}),
    ...(process.env.CI
      ? {
          launchOptions: {
            args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
          },
        }
      : {}),
  },
  webServer: {
    command: 'node ./node_modules/vite/bin/vite.js preview --port 4173 --strictPort',
    url: 'http://localhost:4173/garden-planner/',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
