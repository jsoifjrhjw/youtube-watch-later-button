// ==UserScript==
// @name         YouTube Watch Later Button
// @namespace    https://www.youtube.com/
// @version      1.7.2
// @description  썸네일 오른쪽 위 버튼으로 '나중에 볼 동영상'에 저장/취소하고, 저장된 영상은 체크 표시
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @updateURL    https://raw.githubusercontent.com/jsoifjrhjw/youtube-watch-later-button/main/youtube-watch-later-button.user.js
// @downloadURL  https://raw.githubusercontent.com/jsoifjrhjw/youtube-watch-later-button/main/youtube-watch-later-button.user.js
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


  const innertube = async (endpoint, body) => {
    const ytcfg = window.ytcfg;
    const apiKey = ytcfg?.get?.('INNERTUBE_API_KEY');
    const context = ytcfg?.get?.('INNERTUBE_CONTEXT');
    if (!apiKey || !context) throw new Error('INNERTUBE 설정을 찾을 수 없음');
    const auth = await authHeader();
    if (!auth) throw new Error('로그인 쿠키를 찾을 수 없음');
    // 여러 구글 계정에 로그인돼 있으면 AuthUser가 계정을 가른다. 0으로 고정하면
    // 다른 계정의 '나중에 볼 동영상'을 읽고 쓰게 되므로 페이지의 세션 인덱스를 쓴다.
    const sessionIndex = ytcfg.get?.('SESSION_INDEX');
    const visitorData = ytcfg.get?.('VISITOR_DATA') || context.client?.visitorData;
    const clientNameId = ytcfg.get?.('INNERTUBE_CONTEXT_CLIENT_NAME')
      || (context.client?.clientName === 'MWEB' ? '2' : '1');
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': auth,
      'X-Origin': location.origin,
      'X-Goog-AuthUser': String(sessionIndex ?? '0'),
      'X-Youtube-Client-Name': String(clientNameId),
      'X-Youtube-Client-Version': context.client?.clientVersion || '',
    };
    if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;
    if (ytcfg.get?.('LOGGED_IN')) headers['X-Youtube-Bootstrap-Logged-In'] = 'true';
    if (!innertube._logged) {
      innertube._logged = true;
      console.log('[YT WL Button] 요청 계정 인덱스:', headers['X-Goog-AuthUser'],
        '클라이언트:', context.client?.clientName, clientNameId);
    }
    const res = await fetch(`${location.origin}/youtubei/v1/${endpoint}?key=${apiKey}&prettyPrint=false`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ context, ...body }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`요청 실패: ${res.status} ${detail.slice(0, 300)}`);
    }
    return res.json();
  };

  // 이미 '나중에 볼 동영상'에 들어 있는 영상들을 읽어와 체크 표시에 반영
  const collectVideoIds = (node, out, continuations) => {
    if (!node || typeof node !== 'object') return;
    if (node.playlistVideoRenderer?.videoId) out.add(node.playlistVideoRenderer.videoId);
    // 2026년 새 구조: lockupViewModel.contentId
    if (node.lockupViewModel?.contentId && /^[\w-]{11}$/.test(node.lockupViewModel.contentId)) {
      out.add(node.lockupViewModel.contentId);
    }
    if (node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
      continuations.push(node.continuationItemRenderer.continuationEndpoint.continuationCommand.token);
    }
    const vmToken = node.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand?.token;
    if (vmToken) continuations.push(vmToken);
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((v) => collectVideoIds(v, out, continuations));
      else if (value && typeof value === 'object') collectVideoIds(value, out, continuations);
    }
  };

  const syncSavedFromPlaylist = async () => {
    const found = new Set();
    // 1차: 내부 API로 재생목록 읽기
    try {
      let data = await innertube('browse', { browseId: 'VLWL' });
      for (let page = 0; page < 20; page++) {
        const continuations = [];
        collectVideoIds(data, found, continuations);
        if (!continuations.length) break;
        data = await innertube('browse', { continuation: continuations[0] });
      }
    } catch (err) {
      console.error('[YT WL Button] API 동기화 실패, 페이지 방식으로 재시도', err);
    }
    // 2차: 재생목록 페이지를 직접 읽어 영상 ID 추출
    if (!found.size) {
      try {
        const res = await fetch(`${location.origin}/playlist?list=WL`, { credentials: 'include' });
        const html = await res.text();
        for (const m of html.matchAll(/"playlistVideoRenderer":\{"videoId":"([\w-]{11})"/g)) {
          found.add(m[1]);
        }
        for (const m of html.matchAll(/"contentId":"([\w-]{11})"/g)) {
          found.add(m[1]);
        }
        if (!found.size) {
          for (const m of html.matchAll(/"videoId":"([\w-]{11})","thumbnail"/g)) {
            found.add(m[1]);
          }
        }
      } catch (err) {
        console.error('[YT WL Button] 페이지 동기화 실패', err);
      }
    }
    console.log('[YT WL Button] 목록 동기화 결과:', found.size, '개');
    if (found.size) {
      found.forEach((id) => saved.add(id));
      persist();
      document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((btn) => paint(btn, btn.dataset.videoId));
    }
  };


  // 화면에 보이는 영상마다 '나중에 볼 동영상'에 들어 있는지 직접 확인
  const checkedIds = new Set();
  let checkQueue = [];
  let checking = false;

  const checkOne = async (videoId) => {
    try {
      const data = await innertube('playlist/get_add_to_playlist', { videoIds: [videoId], excludeWatchLater: false });
      // 응답 구조가 바뀌어도 찾을 수 있게 playlistAddToOptionRenderer를 재귀 탐색
      const renderers = [];
      const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (node.playlistAddToOptionRenderer) renderers.push(node.playlistAddToOptionRenderer);
        Object.values(node).forEach((v) => {
          if (Array.isArray(v)) v.forEach(walk);
          else walk(v);
        });
      };
      walk(data);
      const renderer = renderers.find((r) => r.playlistId === 'WL');
      if (!checkOne._logged) {
        checkOne._logged = true;
        console.log('[YT WL Button] 확인 응답 재생목록:', JSON.stringify(renderers.map((r) => [r.playlistId, r.containsSelectedVideos])));
      }
      if (!renderer) return; // 못 찾으면 기존 표시를 지우지 않음
      const contains = renderer.containsSelectedVideos === 'ALL' || renderer.containsSelectedVideos === true;
      if (contains && !saved.has(videoId)) {
        saved.add(videoId);
        persist();
        paintAll(videoId);
      }
      // contains가 false여도 기존 체크는 지우지 않는다. 계정/응답이 어긋난 경우
      // 멀쩡한 체크 기록까지 날아가는 걸 막기 위해서다. 제거는 버튼 클릭으로만.
    } catch (err) {
      console.error('[YT WL Button] 저장 여부 확인 실패', videoId, err);
    }
  };

  const runCheckQueue = async () => {
    if (checking) return;
    checking = true;
    while (checkQueue.length) {
      const videoId = checkQueue.shift();
      if (checkedIds.has(videoId)) continue;
      checkedIds.add(videoId);
      await checkOne(videoId);
    }
    checking = false;
  };

  const queueChecks = () => {
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((btn) => {
      const id = btn.dataset.videoId;
      if (id && !checkedIds.has(id) && !checkQueue.includes(id)) checkQueue.push(id);
    });
    runCheckQueue();
  };

  const editWatchLater = async (videoId, add) => {
    const action = add
      ? { action: 'ACTION_ADD_VIDEO', addedVideoId: videoId }
      : { action: 'ACTION_REMOVE_VIDEO_BY_VIDEO_ID', removedVideoId: videoId };
    const data = await innertube('browse/edit_playlist', { playlistId: 'WL', actions: [action] });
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
      left: 8px;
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

  const inShorts = (el) => !!el.closest(
    'ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer, ' +
    'ytm-shorts-lockup-view-model, ytd-shorts-lockup-view-model, [is-shorts], ' +
    'a[href*="/shorts/"]'
  );

  const inPlaylistPanel = (anchor) => !!anchor.closest(
    'ytd-playlist-panel-renderer, ytd-playlist-panel-video-renderer, #playlist, ' +
    'ytm-playlist-panel-renderer, .playlist-panel, [class*="playlist-panel"]'
  );

  const attach = (anchor) => {
    const videoId = videoIdFromHref(anchor.getAttribute('href') || '');
    if (!videoId) return;
    if (inPlaylistPanel(anchor) || inShorts(anchor)) return;

    // 버튼을 링크 안에 넣으면 유튜브 이동 처리가 썸네일 클릭을 취소한다.
    // 링크를 감싸는 래퍼를 만들어 버튼을 링크 바깥 형제로 얹는다.
    let wrap = anchor.parentElement?.classList.contains('yt-wl-wrap')
      ? anchor.parentElement : null;
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'yt-wl-wrap';
      wrap.style.position = 'relative';
      wrap.style.display = 'block';
      anchor.parentElement.insertBefore(wrap, anchor);
      wrap.appendChild(anchor);
    }
    const existing = wrap.querySelector(`:scope > .${BUTTON_CLASS}`);
    if (existing) {
      if (existing.dataset.videoId !== videoId) {
        existing.dataset.videoId = videoId;
        paint(existing, videoId);
      }
      return;
    }

    const btn = document.createElement('div');
    btn.setAttribute('role', 'button');
    btn.className = BUTTON_CLASS;
    btn.dataset.videoId = videoId;
    paint(btn, videoId);
    btn.addEventListener('click', (e) => onClick(e, btn.dataset.videoId), true);
    wrap.appendChild(btn);
  };

  const scan = () => {
    document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((btn) => {
      const host = btn.parentElement?.querySelector(':scope > a[href]');
      const hostId = host ? videoIdFromHref(host.getAttribute('href') || '') : null;
      if (inPlaylistPanel(btn) || inShorts(btn) || !hostId) btn.remove();
    });
    document.querySelectorAll('a[href*="/watch?v="]').forEach((anchor) => {
      // 썸네일 링크만: 이미지가 들어 있거나 썸네일 컨테이너인 경우
      if (anchor.querySelector('img, yt-image, .yt-core-image') ||
          anchor.id === 'thumbnail' ||
          anchor.classList.contains('media-item-thumbnail-container') ||
          anchor.classList.contains('yt-lockup-view-model__content-image')) {
        attach(anchor);
      }
    });
  };

  let scheduled = false;
  const scheduleScan = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
      clearTimeout(scheduleScan._t);
      scheduleScan._t = setTimeout(queueChecks, 800);
    });
  };

  new MutationObserver(scheduleScan).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', scheduleScan);
  scan();
  syncSavedFromPlaylist().then(queueChecks);
  setTimeout(queueChecks, 1500);
})();
