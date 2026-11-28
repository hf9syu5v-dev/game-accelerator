// ==UserScript==
// @name         YouTube 原生简体中文字幕修复器
// @namespace    local.youtube.native.zh.repair
// @version      1.1.0
// @description  仅对 YouTube 原生 timedtext 自动翻译请求做简体中文语言代码回退；不创建字幕层。
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  const PREFIX = '[YT 原生字幕修复]';
  const TARGETS = ['zh-CN', 'zh-Hans', 'zh'];
  const originalFetch = window.fetch;
  const seen = new Set();

  function log(...args) { console.info(PREFIX, ...args); }
  function isTargetTimedtext(input) {
    try {
      const raw = input instanceof Request ? input.url : String(input);
      const u = new URL(raw, location.href);
      return u.hostname.endsWith('youtube.com') &&
        u.pathname.endsWith('/api/timedtext') &&
        u.searchParams.has('tlang') &&
        TARGETS.includes(u.searchParams.get('tlang'));
    } catch { return false; }
  }
  function candidates(input) {
    const raw = input instanceof Request ? input.url : String(input);
    const u = new URL(raw, location.href);
    const current = u.searchParams.get('tlang');
    return TARGETS.filter(code => code !== current).map(code => {
      const next = new URL(u);
      next.searchParams.set('tlang', code);
      return next.href;
    });
  }
  function usable(body) {
    const s = String(body || '').trim();
    if (!s || /<\?xml[^>]*>\s*$/i.test(s)) return false;
    try {
      const j = JSON.parse(s);
      if (Array.isArray(j.events)) {
        return j.events.some(e => Array.isArray(e.segs) &&
          e.segs.some(seg => typeof seg.utf8 === 'string' && seg.utf8.trim()));
      }
    } catch {}
    return /<(?:text|p)\b[^>]*>[^<\s]/i.test(s) ||
      /<(?:text|p)\b[^>]*>.*?\S.*?<\/(?:text|p)>/is.test(s);
  }

  if (typeof originalFetch === 'function') {
    window.fetch = async function(input, init) {
      if (!isTargetTimedtext(input)) return originalFetch.apply(this, arguments);
      let response;
      try {
        response = await originalFetch.apply(this, arguments);
        const body = await response.clone().text();
        if (response.ok && usable(body)) {
          log('原语言代码响应含字幕，直接交还播放器');
          return response;
        }
        log('原语言代码响应无可用字幕，尝试简体中文别名', response.status);
      } catch (error) {
        log('原请求异常，尝试简体中文别名', String(error));
      }

      for (const url of candidates(input)) {
        try {
          let nextInput = url;
          if (input instanceof Request) nextInput = new Request(url, input);
          const nextResponse = await originalFetch.call(this, nextInput, init);
          const body = await nextResponse.clone().text();
          if (nextResponse.ok && usable(body)) {
            log('回退成功', new URL(url).searchParams.get('tlang'), 'HTTP', nextResponse.status);
            return nextResponse;
          }
          log('回退响应无可用字幕', new URL(url).searchParams.get('tlang'), nextResponse.status);
        } catch (error) {
          log('回退请求失败', String(error));
        }
      }
      if (response) return response;
      throw new TypeError('YouTube timedtext 简体中文回退均失败');
    };
  }

  // XHR 仅记录诊断信息，不改写原生请求或响应。
  if (window.XMLHttpRequest) {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      this.__ytZhRepairUrl = String(url);
      return originalOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      if (this.__ytZhRepairUrl && /\/api\/timedtext/.test(this.__ytZhRepairUrl)) {
        this.addEventListener('load', function() {
          let length = 'unavailable';
          try {
            if (typeof this.responseText === 'string') length = this.responseText.length;
            else if (this.response && typeof this.response.byteLength === 'number') length = this.response.byteLength;
          } catch {}
          log('XHR timedtext 诊断：HTTP', this.status, '响应长度', length);
        }, { once: true });
      }
      return originalSend.apply(this, arguments);
    };
  }
  log('已加载；仅监测 YouTube 原生翻译字幕请求');
})();
