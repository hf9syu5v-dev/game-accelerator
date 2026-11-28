const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

const VIDEO_URL = process.env.YOUTUBE_TEST_URL || 'https://www.youtube.com/watch?v=rKXQ8GN0KsE';
const USERSCRIPT = path.resolve(__dirname, '../../userscripts/youtube-native-zh-caption-repair.user.js');

async function clickMenuItem(page, pattern, timeout = 12000) {
  const item = page.locator('.ytp-menuitem').filter({ hasText: pattern }).first();
  await expect(item).toBeVisible({ timeout });
  await item.click();
}
async function enableChineseAutoTranslate(page) {
  const player = page.locator('#movie_player');
  const cc = player.locator('.ytp-captions-button');
  await expect(cc).toBeVisible({ timeout: 30000 });
  if (await cc.getAttribute('aria-pressed') !== 'true') await cc.click();
  await page.waitForTimeout(1500);
  await player.locator('.ytp-settings-button').click();
  await clickMenuItem(page, /字幕|Subtitles|Closed captions/i);
  await clickMenuItem(page, /自动翻译|Auto-translate/i);
  await clickMenuItem(page, /中文（简体）|中文\s*\(简体\)|Chinese\s*\(Simplified\)/i);
  await page.waitForTimeout(7000);
}
async function visibleChineseCaption(page) {
  const segments = page.locator('.ytp-caption-segment');
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    const joined = (await segments.allTextContents().catch(() => [])).join('').trim();
    if (/[\u3400-\u9fff]/.test(joined)) return joined;
    await page.waitForTimeout(500);
  }
  return '';
}
test('48 Hours native Simplified Chinese captions survive three CC off/on cycles', async ({ page }) => {
  const diagnostics = [];
  page.on('console', msg => { if (msg.text().includes('[YT 原生字幕修复]')) diagnostics.push(msg.text()); });
  page.on('pageerror', err => diagnostics.push('PAGE_ERROR ' + err.message));
  await page.addInitScript({ path: USERSCRIPT });
  await page.goto(VIDEO_URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const consent = page.getByRole('button', { name: /Accept all|接受全部|同意全部/i }).first();
  if (await consent.isVisible({ timeout: 2500 }).catch(() => false)) await consent.click();
  await expect(page.locator('#movie_player')).toBeVisible({ timeout: 45000 });
  await page.waitForTimeout(5000);
  await enableChineseAutoTranslate(page);
  const initial = await visibleChineseCaption(page);
  expect(initial, 'No Chinese text after selecting YouTube Auto-translate').toMatch(/[\u3400-\u9fff]/);
  const cc = page.locator('#movie_player .ytp-captions-button');
  for (let round = 1; round <= 3; round++) {
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'false', { timeout: 5000 });
    await page.waitForTimeout(1200);
    await cc.click();
    await expect(cc).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
    const text = await visibleChineseCaption(page);
    expect(text, `Chinese captions missing after CC cycle ${round}`).toMatch(/[\u3400-\u9fff]/);
    diagnostics.push(`PASS cycle ${round}: ${text.slice(0, 100)}`);
  }
  fs.mkdirSync('artifacts', { recursive: true });
  await page.screenshot({ path: 'artifacts/48hours-chinese-captions.png' });
  fs.writeFileSync('artifacts/diagnostics.txt', diagnostics.join('\n') + '\n');
});
