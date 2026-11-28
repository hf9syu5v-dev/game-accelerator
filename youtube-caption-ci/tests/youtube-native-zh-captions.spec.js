const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const VIDEO_URL = process.env.YOUTUBE_TEST_URL ||
  'https://www.youtube.com/watch?v=-FOCpMAww28&hl=en';
const USERSCRIPT = path.resolve(__dirname, '../../userscripts/youtube-native-zh-caption-repair.user.js');

function ccButton(page) {
  return page.locator('#movie_player .ytp-subtitles-button, #movie_player button[aria-label*="Subtitles"], #movie_player button[title*="Subtitles"]').first();
}
async function revealPlayerControls(page) {
  const player = page.locator('#movie_player');
  await player.scrollIntoViewIfNeeded();
  const bounds = await player.boundingBox();
  if (bounds) {
    await page.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height * 0.5);
  } else {
    await player.hover();
  }
  await page.waitForTimeout(900);
}
async function clickMenuItem(page, pattern, timeout = 15000) {
  const item = page.locator('.ytp-menuitem').filter({ hasText: pattern }).first();
  await expect(item).toBeVisible({ timeout });
  await item.click();
}
async function enableChineseAutoTranslate(page) {
  const player = page.locator('#movie_player');
  const cc = ccButton(page);
  await revealPlayerControls(page);
  await expect(cc).toBeVisible({ timeout: 45000 });
  if ((await cc.getAttribute('aria-pressed')) !== 'true') await cc.click();
  await page.waitForTimeout(1200);
  await revealPlayerControls(page);
  await player.locator('.ytp-settings-button').click();
  await clickMenuItem(page, /字幕|Subtitles|Closed captions/i);
  await clickMenuItem(page, /自动翻译|Auto-translate/i);
  await clickMenuItem(page, /中文（简体）|中文\s*\(简体\)|Chinese\s*\(Simplified\)/i);
  await page.waitForTimeout(6000);
}
async function visibleChineseCaption(page) {
  const segments = page.locator('.ytp-caption-segment');
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const joined = (await segments.allTextContents().catch(() => [])).join('').trim();
    if (/[\u3400-\u9fff]/.test(joined)) return joined;
    await page.waitForTimeout(500);
  }
  return '';
}
test('TED native Simplified Chinese captions survive three CC off/on cycles', async ({ page }) => {
  const diagnostics = [];
  fs.mkdirSync('artifacts', { recursive: true });
  page.on('console', msg => {
    if (msg.text().includes('[YT 原生字幕修复]')) diagnostics.push('USERSCRIPT ' + msg.text());
  });
  page.on('pageerror', err => diagnostics.push('PAGE_ERROR ' + err.message));
  page.on('requestfailed', req => {
    if (/youtube|googlevideo|timedtext/i.test(req.url()))
      diagnostics.push('REQUEST_FAILED ' + req.url() + ' :: ' + req.failure()?.errorText);
  });
  await page.addInitScript({ path: USERSCRIPT });
  await page.goto(VIDEO_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(9000);

  const initialState = await page.evaluate(() => {
    const p = window.ytInitialPlayerResponse;
    const player = document.querySelector('#movie_player');
    const video = document.querySelector('video');
    return {
      title: document.title,
      bodyText: (document.body?.innerText || '').slice(0, 2500),
      playerFound: !!player,
      playerClass: player?.className || null,
      ccButtons: document.querySelectorAll('#movie_player .ytp-subtitles-button, #movie_player .ytp-captions-button').length,
      ccButtonLabel: document.querySelector('#movie_player .ytp-subtitles-button')?.getAttribute('aria-label') || null,
      videoReadyState: video?.readyState ?? null,
      videoError: video?.error?.message || null,
      playabilityStatus: p?.playabilityStatus?.status || null,
      playabilityReason: p?.playabilityStatus?.reason || null,
      captionTracks: p?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length ?? null
    };
  });
  diagnostics.push('INITIAL_STATE ' + JSON.stringify(initialState));
  await page.screenshot({ path: 'artifacts/initial-page.png' }).catch(() => {});

  if (initialState.playabilityStatus === 'LOGIN_REQUIRED' && /not a bot/i.test(initialState.bodyText)) {
    const videoId = new URL(VIDEO_URL).searchParams.get('v');
    if (videoId) {
      diagnostics.push('WATCH_PAGE_BLOCKED: trying the official YouTube embed player');
      await page.setExtraHTTPHeaders({ referer: 'https://www.youtube.com/' });
      await page.goto('https://www.youtube.com/embed/' + videoId + '?hl=en&cc_load_policy=1&origin=https%3A%2F%2Fwww.youtube.com', {
        waitUntil: 'domcontentloaded', timeout: 90000
      });
      await page.waitForTimeout(10000);
      const embedState = await page.evaluate(() => {
        const p = window.ytInitialPlayerResponse;
        const player = document.querySelector('#movie_player');
        const video = document.querySelector('video');
        return {
          bodyText: (document.body?.innerText || '').slice(0, 1800),
          playerFound: !!player,
          ccLabel: player?.querySelector('.ytp-subtitles-button')?.getAttribute('aria-label') || null,
          videoReadyState: video?.readyState ?? null,
          playabilityStatus: p?.playabilityStatus?.status || null,
          playabilityReason: p?.playabilityStatus?.reason || null,
          captionTracks: p?.captions?.playerCaptionsTracklistRenderer?.captionTracks?.length ?? null
        };
      });
      diagnostics.push('EMBED_STATE ' + JSON.stringify(embedState));
      await page.screenshot({ path: 'artifacts/embed-page.png' }).catch(() => {});
      if (/not a bot|Error 153|Video player configuration error|Error code:\\s*152|This video is unavailable/i.test(embedState.bodyText) ||
          /confirm you.?re not a bot/i.test(embedState.playabilityReason || '')) {
        fs.writeFileSync('artifacts/diagnostics.txt', diagnostics.join('\\n') + '\\n');
        test.skip(true, 'YouTube blocks the watch page or rejects the embedded player on the GitHub-hosted browser.');
      }
    } else {
      fs.writeFileSync('artifacts/diagnostics.txt', diagnostics.join('\\n') + '\\n');
      test.skip(true, 'YouTube watch page requires bot verification and no video ID was available for embed fallback.');
    }
  }

  const consent = page.getByRole('button', { name: /Accept all|接受全部|同意全部/i }).first();
  if (await consent.isVisible({ timeout: 1500 }).catch(() => false)) {
    await consent.click();
    await page.waitForTimeout(5000);
  }

  try {
    await enableChineseAutoTranslate(page);
  } catch (error) {
    diagnostics.push('SETUP_FAILED ' + error.message);
    await page.screenshot({ path: 'artifacts/setup-failed.png' }).catch(() => {});
    fs.writeFileSync('artifacts/diagnostics.txt', diagnostics.join('\n') + '\n');
    throw error;
  }

  const initial = await visibleChineseCaption(page);
  expect(initial, 'No Chinese text after selecting YouTube Auto-translate').toMatch(/[\u3400-\u9fff]/);
  const cc = ccButton(page);
  for (let round = 1; round <= 3; round++) {
    await revealPlayerControls(page);
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'false', { timeout: 7000 });
    await page.waitForTimeout(1200);
    await revealPlayerControls(page);
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'true', { timeout: 7000 });
    const text = await visibleChineseCaption(page);
    expect(text, 'Chinese captions missing after CC cycle ' + round).toMatch(/[\u3400-\u9fff]/);
    diagnostics.push('PASS cycle ' + round + ': ' + text.slice(0, 100));
  }
  await page.screenshot({ path: 'artifacts/TED-chinese-captions.png' });
  fs.writeFileSync('artifacts/diagnostics.txt', diagnostics.join('\n') + '\n');
});
