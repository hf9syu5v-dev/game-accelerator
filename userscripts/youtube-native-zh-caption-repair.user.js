// ==UserScript==
// @name         YouTube 原生简体中文字幕修复器
// @namespace    local.youtube.native.zh.repair
// @version      1.2.0
// @description  对 YouTube 原生 timedtext 自动翻译请求做简体中文语言代码兼容回退；不创建字幕层。
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  const PREFIX = '[YT 原生字幕修复]';
  const TARGETS = ['zh-CN', 'zh-Hans', 'zh'];
  const originalFetch = window.fetch;

  function log(...args) { console.info(PREFIX, ...args); }
  function parseTimedtext(input) {
    try {
      const raw = input instanceof Request ? input.url : String(input);
      const u = new URL(raw, location.href);
      const isYouTube = /(^|\\.)youtube\\.com$/i.test(u.hostname);
      const isTimedtext = /(?:^|\\/)api\\/timedtext$|(?:^|\\/)timedtext$/i.test(u.pathname);
      if (!isYouTube || !isTimedtext || !u.searchParams.has('tlang')) return null;
      return u;
    } catch { return null; }
  }
  function candidates(url) {
    const current = (url.searchParams.get('tlang') || '').toLowerCase();
    return TARGETS.filter(code => code.toLowerCase() !== current).map(code => {
      const next = new URL(url.href);
      next.searchParams.set('tlang', code);
      return next.href;
    });
  }
  function usable(body) {
    const s = String(body || '').trim();
    if (!s) return false;
    try {
      const j = JSON.parse(s);
      if (Array.isArray(j.events)) {
        return j.events.some(e => Array.isArray(e.segs) &&
          e.segs.some(seg => typeof seg.utf8 === 'string' && seg.utf8.trim()));
      }
    } catch {}
    // YouTube caption XML may be <transcript><text>...</text></transcript>
    // or srv3 <timedtext><body><p>...</p></body></timedtext>.
    return /<(?:text|p)\\b[^>]*>[\\s\\S]*?\\S[\\s\\S]*?<\\/(?:text|p)>/i.test(s);
  }

  if (typeof originalFetch === 'function') {
    window.fetch = async function(input, init) {
      const url = parseTimedtext(input);
      if (!url || !TARGETS.some(code => code.toLowerCase() ===
          (url.searchParams.get('tlang') || '').toLowerCase())) {
        return originalFetch.apply(this, arguments);
      }

      let originalResponse;
      try {
        originalResponse = await originalFetch.apply(this, arguments);
        const body = await originalResponse.clone().text();
        if (originalResponse.ok && usable(body)) {
          log('原语言代码响应含字幕', url.searchParams.get('tlang'));
          return originalResponse;
        }
        log('原语言代码响应无可用字幕，尝试别名', url.searchParams.get('tlang'), 'HTTP', originalResponse.status);
      } catch (error) {
        log('原请求异常，尝试别名', String(error));
      }

      for (const candidate of candidates(url)) {
        try {
          const nextInput = input instanceof Request ? new Request(candidate, input) : candidate;
          const nextResponse = await originalFetch.call(this, nextInput, init);
          const body = await nextResponse.clone().text();
          if (nextResponse.ok && usable(body)) {
            log('回退成功', new URL(candidate).searchParams.get('tlang'), 'HTTP', nextResponse.status);
            return nextResponse;
          }
          log('回退无有效字幕', new URL(candidate).searchParams.get('tlang'), 'HTTP', nextResponse.status);
        } catch (error) {
          log('回退请求异常', String(error));
        }
      }
      if (originalResponse) return originalResponse;
      throw new TypeError('YouTube timedtext 简体中文别名回退均失败');
    };
  }

  // XHR 只输出诊断，不改变原生请求和响应。
  if (window.XMLHttpRequest) {
    const originalOpen = XMLHttpRequest.prototype.open;
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url) {
      this.__ytZhRepairUrl = String(url);
      return originalOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function() {
      if (this.__ytZhRepairUrl && /(?:\\/api)?\\/timedtext(?:[?#]|$)/i.test(this.__ytZhRepairUrl)) {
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
  log('v1.2.0 已加载；只处理 YouTube 原生 timedtext 简体中文翻译请求');
})();
