// Walks the built GitHub Pages tour (site/) in MS Edge: npm run test:tour. Build the site first: npm run tour:build.
// Kept apart from playwright.config.js, which starts a throw-away Lumen; this one only serves static files.
const { defineConfig } = require('@playwright/test');

const PORT = Number(process.env.E2E_TOUR_PORT) || 4392; // like E2E_PORT in e2e/paths.js, for when 4392 is taken

module.exports = defineConfig({
  testDir: './e2e',
  testMatch: '**/tour.spec.js',
  outputDir: './e2e/results/tour',
  workers: 1,
  timeout: 120_000, // replies are paced as in the films, so a chapter takes a minute or more
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    channel: 'msedge', // the Edge already installed on this computer; no browser download
    viewport: { width: 1440, height: 900 }, // the size the captures were taken at
    screenshot: 'only-on-failure',
  },
  webServer: { command: `node scripts/tour/serve.js --port ${PORT}`, url: `http://127.0.0.1:${PORT}/`, reuseExistingServer: false, timeout: 30_000 },
});
