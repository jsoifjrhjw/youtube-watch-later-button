// ==UserScript==
// @name         YouTube Watch Later Button
// @namespace    https://www.youtube.com/
// @version      1.1.0
// @description  썸네일 오른쪽 위 버튼으로 '나중에 볼 동영상'에 저장/취소하고, 저장된 영상은 체크 표시
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const STORAGE_KEY = 'yt-wl-button-saved-videos';
  const BUTTON_CLASS = 'yt-wl-button';

  // ---------- 저장 상태 (이 스크립트로 저장한 것만 기록) ----------
  const loadSaved = () => {
    try {
      return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'));
    } catch {
      return new Set();
    }
  };
  const saved = loadSaved();
  const persist = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...saved]));
    } catch { /* 무시 */ }
  };

  // ---------- 유튜브 내부 API ----------
  const getCookie = (name) => {
    const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return match ? decodeURIComponent(match[1]) : null;
  };

  const sha1 = async (text) => {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  };

  const authHeader = async () => {
    const sapisid = getCookie('SAPISID') || getCookie('__Secure-3PAPISID');
    if (!sapisid) return null;
    const timestamp = Math.floor(Date.now() / 1000);
    const hash = await sha1(`${timestamp} ${sapisid} ${location.origin}`);
    return `SAPISIDHASH ${timestamp}_${hash}`;
  };

  const editWatchLater = async (videoId, add) => {
    const ytcfg = window.ytcfg;
    const apiKey = ytcfg?.get?.('INNERTUBE_API_KEY');
    const context = ytcfg?.get?.('INNERTUBE_CONTEXT');
    if (!apiKey || !context) throw new Error('INNERTUBE 설정을 찾을 수 없음');

    const auth = await authHeader();
    if (!auth) throw new Error('로그인 쿠키를 찾을 수 없음');

    const action = add
      ? { action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }
      : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId };

    const res = await fetch(`${location.origin}/youtubei/v1/browse/edit_playlist?key=${apiKey}&prettyPrint=false`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': auth,
        'X-Origin': location.origin,
        'X-Youtube-Client-Name': String(context.client?.clientName === 'WEB' ? 1 : 1),
        'X-Youtube-Client-Version': context.client?.clientVersion || '',
      },
      body: JSON.stringify({
        context,
        playlistId: 'WL',
        actions: [action],
      }),
    });

    if (!res.ok) throw new Error(`요청 실패: ${res.status}`);
    const data = await res.json().catch(() => ({}));
    if (data.status && data.status !== 'STATUS_SUCCEEDED') {
      throw new Error(`처리 실패: ${data.status}`);
    }
  };

  // ---------- 버튼 ----------
  const style = document.createElement('style');
  style.textContent = `
    .${BUTTON_CLASS} {
      position: absolute;
      top: 8px;
      right: 8px;
      z-index: 20;
      width: 36px;
      height: 36px;
      border: none;
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.85);
      color: #fff;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 1;
      padding: 0;
    }
    .${BUTTON_CLASS}:hover { background: rgba(0, 0, 0, 1); }
    .${BUTTON_CLASS}.saved { background: #065fd4; }
    .${BUTTON_CLASS}.busy { pointer-events: none; opacity: 0.6; }
  `;
  document.head.appendChild(style);

  const paint = (btn, videoId) => {
    const isSaved = saved.has(videoId);
    btn.textContent = isSaved ? '✓' : '＋';
    btn.classList.toggle('saved', isSaved);
    btn.title = isSaved ? '나중에 볼 동영상에서 제거' : '나중에 볼 동영상에 저장';
    btn.setAttribute('aria-label', btn.title);
  };

  const paintAll = (videoId) => {
    document.querySelectorAll(`.${BUTTON_CLASS}[data-video-id="${videoId}"]`)
      .forEach((btn) => paint(btn, videoId));
  };

  const onClick = async (event, videoId) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const btn = event.currentTarget;
    if (btn.classList.contains('busy')) return;
    btn.classList.add('busy');

    const add = !saved.has(videoId);
    try {
      await editWatchLater(videoId, add);
      if (add) saved.add(videoId); else saved.delete(videoId);
      persist();
      paintAll(videoId);
    } catch (err) {
      console.error('[YT WL Button]', err);
      btn.textContent = '!';
      setTimeout(() => paint(btn, videoId), 1500);
    } finally {
      btn.classList.remove('busy');
    }
  };

  // ---------- 썸네일 찾기 ----------
  const videoIdFromHref = (href) => {
    try {
      const url = new URL(href, location.origin);
      if (url.pathname === '/watch') return url.searchParams.get('v');
      return null; // 쇼츠 등은 제외
    } catch {
      return null;
    }
  };

  const attach = (anchor) => {
    const videoId = videoIdFromHref(anchor.getAttribute('href') || '');
    if (!videoId) return;

    const container = anchor.closest('ytd-thumbnail, yt-thumbnail-view-model, .video-thumbnail-container-compact, .media-item-thumbnail-container') || anchor;
    if (container.querySelector(`:scope > .${BUTTON_CLASS}`)) return;

    if (getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = BUTTON_CLASS;
    btn.dataset.videoId = videoId;
    paint(btn, videoId);
    btn.addEventListener('click', (e) => onClick(e, videoId), true);
    container.appendChild(btn);
  };

  const scan = () => {
    document.querySelectorAll([
      'a#thumbnail[href*="/watch"]',
      'a.yt-lockup-view-model__content-image[href*="/watch"]',
      // 모바일 사이트 (m.youtube.com)
      'a.media-item-thumbnail-container[href*="/watch"]',
      'ytm-video-with-context-renderer a[href*="/watch"]:has(img)',
      'ytm-compact-video-renderer a[href*="/watch"]:has(img)',
      'ytm-media-item a[href*="/watch"]:has(img)',
    ].join(', ')).forEach(attach);
  };

  let scheduled = false;
  const scheduleScan = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
    });
  };

  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', scheduleScan);
  scan();
})();
