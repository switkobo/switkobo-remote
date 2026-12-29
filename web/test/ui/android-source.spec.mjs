import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

const sandbox = await readFile(new URL('../../../android/app/src/main/assets/playback/source-sandbox.js', import.meta.url), 'utf8');
test.use({serviceWorkers: 'allow'});
test.beforeEach(async ({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'Android System WebView uses Chromium');
  await page.addInitScript(sandbox);
});

test('provider can subscribe to worker events and request its playlist', async ({page}) => {
  const errors = [], playlists = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('https://source.example.test/**', async route => {
    if (route.request().url().endsWith('/master.m3u8')) {
      playlists.push(route.request().url());
      return route.fulfill({contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXTINF:6,\nclip.ts\n#EXT-X-ENDLIST'});
    }
    await route.fulfill({contentType: 'text/html', headers: {'Content-Security-Policy': "worker-src 'none'"}, body: `
      <script>
        // Provider startup uses this event API before initializing its player.
        navigator.serviceWorker.addEventListener('message', () => {});
        fetch('/master.m3u8').then(response => response.text()).then(text => document.body.textContent = text);
      </script><body></body>`});
  });
  await page.goto('https://source.example.test/watch');
  await expect(page.locator('body')).toContainText('#EXTM3U');
  expect(playlists).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('retaining the event API does not enable workers or bypass transports', async ({page}) => {
  const scripts = [];
  await page.route('https://source.example.test/**', route => {
    if (route.request().url().endsWith('/worker.js')) scripts.push(route.request().url());
    return route.fulfill({contentType: 'text/html', headers: {'Content-Security-Policy': "worker-src 'none'"}, body: '<body>Source</body>'});
  });
  await page.goto('https://source.example.test/watch');
  const result = await page.evaluate(async () => {
    let rejected = false;
    try { await navigator.serviceWorker.register('/worker.js'); } catch { rejected = true; }
    return {rejected, serviceWorker: typeof navigator.serviceWorker.addEventListener,
      transports: ['Worker', 'SharedWorker', 'WebSocket', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection'].map(name => typeof globalThis[name])};
  });
  expect(result.serviceWorker).toBe('function');
  expect(result.rejected).toBe(true);
  expect(result.transports.every(value => value === 'undefined')).toBe(true);
  expect(scripts).toEqual([]);
});
