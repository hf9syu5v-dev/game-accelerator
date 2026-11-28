module.exports = {
  testDir: './tests',
  timeout: 180000,
  retries: 0,
  reporter: [['list']],
  use: { browserName: 'chromium', headless: false, viewport: { width: 1365, height: 768 },
    locale: 'en-US', timezoneId: 'Europe/Amsterdam',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } }
};
