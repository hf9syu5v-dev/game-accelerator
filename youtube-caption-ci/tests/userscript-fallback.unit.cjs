const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('empty zh-CN timedtext response falls back to usable zh-Hans XML', async () => {
  const scriptPath = path.resolve(__dirname, '../../userscripts/youtube-native-zh-caption-repair.user.js');
  const source = fs.readFileSync(scriptPath, 'utf8');
  const requested = [];
  const originalFetch = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    requested.push(url);
    if (new URL(url).searchParams.get('tlang') === 'zh-Hans') {
      return new Response('<transcript><text start="0" dur="2">你好，世界</text></transcript>', {
        status: 200,
        headers: { 'content-type': 'text/xml' }
      });
    }
    return new Response('', { status: 200 });
  };
  const window = { fetch: originalFetch, XMLHttpRequest: undefined };
  const context = {
    window,
    URL,
    Request,
    Response,
    location: { href: 'https://www.youtube.com/watch?v=fixture' },
    console: { info() {} }
  };
  vm.runInNewContext(source, context, { filename: 'youtube-native-zh-caption-repair.user.js' });

  const response = await window.fetch('https://www.youtube.com/api/timedtext?v=fixture&tlang=zh-CN');
  const body = await response.text();

  assert.equal(response.status, 200);
  assert.match(body, /你好，世界/);
  assert.equal(requested.length, 2);
  assert.equal(new URL(requested[0]).searchParams.get('tlang'), 'zh-CN');
  assert.equal(new URL(requested[1]).searchParams.get('tlang'), 'zh-Hans');
});
