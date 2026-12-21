// ==UserScript==
// @name         YT Dub — OpenRouter voice-over dub
// @namespace    ytdub-openrouter
// @version      0.1.0
// @description  VOT-style voice-over dub for YouTube: auto subtitles -> OpenRouter translation -> TTS dub over lowered original audio
// @author       yt-dub
// @match        https://www.youtube.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
  "use strict";

  const STORE_KEY = "ytdub_script_cfg_v1";
  const API_BASE = "https://openrouter.ai/api/v1";

  const DEFAULTS = {
    apiKey: "",
    subtitlesProxy: "",
    textModel: "google/gemini-3.5-flash-lite",
    ttsModel: "google/gemini-3.8-flash-tts",
    ttsVoice: "Zephyr",
    targetLang: "uk",
    ttsFormat: "wav",
    duckVolume: 15,
    autoDub: false,
    showOrig: false,
  };

  function loadCfg() {
    try {
      return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || "{}") };
    } catch {
      return { ...DEFAULTS };
    }
  }

  let cfg = loadCfg();

  function saveCfg() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(cfg));
    } catch {}
  }

  const state = {
    videoId: "",
    cues: [],
    activeIdx: -1,
    dubActive: false,
    audio: new Audio(),
    timer: null,
    originalVolume: 1,
    runId: 0,
  };

  let panel = null;
  let statusEl = null;
  let stopBtn = null;
  let overlayEl = null;
  let overlayTr = null;
  let overlayOrig = null;
  let modalEl = null;

  function injectStyles() {
    const css = `
      .ytdub-panel { position: absolute; top: 48px; right: 12px; z-index: 60; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; font-family: Roboto, Arial, sans-serif; }
      .ytdub-row { display: flex; gap: 6px; }
      .ytdub-btn { background: rgba(0,0,0,.65); color: #fff; border: 1px solid rgba(255,255,255,.35); border-radius: 6px; padding: 6px 10px; cursor: pointer; font-size: 13px; }
      .ytdub-btn:hover { background: rgba(0,0,0,.85); }
      .ytdub-status { display: none; max-width: 340px; font-size: 12px; line-height: 1.35; color: #fff; background: rgba(0,0,0,.7); padding: 5px 8px; border-radius: 6px; }
      .ytdub-status.ok { color: #4ade80; }
      .ytdub-status.warn { color: #fbbf24; }
      .ytdub-status.err { color: #f87171; }
      .ytdub-overlay { position: absolute; left: 5%; right: 5%; bottom: 56px; z-index: 59; text-align: center; pointer-events: none; display: none; font-family: Roboto, Arial, sans-serif; }
      .ytdub-overlay .ytdub-tr { display: inline-block; background: rgba(0,0,0,.65); color: #fff; font-size: 22px; line-height: 1.3; padding: 4px 10px; border-radius: 6px; }
      .ytdub-overlay .ytdub-orig { display: block; width: fit-content; margin: 4px auto 0; background: rgba(0,0,0,.45); color: #d4d4d4; font-size: 14px; padding: 2px 8px; border-radius: 6px; }
      .ytdub-modal { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,.55); display: none; align-items: center; justify-content: center; font-family: Roboto, Arial, sans-serif; }
      .ytdub-modal.open { display: flex; }
      .ytdub-dialog { background: #1c1c1e; color: #eee; width: 440px; max-width: 92vw; max-height: 85vh; overflow: auto; border-radius: 10px; padding: 16px; font-size: 14px; }
      .ytdub-dialog h2 { margin: 0 0 12px; font-size: 17px; }
      .ytdub-dialog label { display: block; margin: 10px 0 4px; color: #bbb; font-size: 13px; }
      .ytdub-dialog input[type="text"], .ytdub-dialog input[type="password"], .ytdub-dialog input[type="url"], .ytdub-dialog select { width: 100%; box-sizing: border-box; background: #2c2c2e; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 7px 9px; font-size: 14px; }
      .ytdub-dialog input[type="range"] { width: 100%; }
      .ytdub-dialog .ytdub-check { display: flex; gap: 8px; align-items: center; margin: 10px 0; color: #eee; }
      .ytdub-dialog .ytdub-check input { width: auto; }
      .ytdub-dialog .ytdub-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
      .ytdub-dialog button { background: #2c2c2e; color: #eee; border: 1px solid #444; border-radius: 6px; padding: 7px 12px; cursor: pointer; font-size: 13px; }
      .ytdub-dialog button.ytdub-primary { background: #0ea5e9; border-color: #0ea5e9; color: #06121c; font-weight: 600; }
    `;
    const style = document.createElement("style");
    style.id = "ytdub-style";
    style.textContent = css;
    document.head.appendChild(style);
  }

  function setStatus(text, kind = "") {
    if (!statusEl) return;
    statusEl.textContent = text;
    statusEl.className = "ytdub-status" + (kind ? " " + kind : "");
    statusEl.style.display = text ? "block" : "none";
  }

  function getPlayer() {
    return document.querySelector(".html5-video-player");
  }

  function getVideo() {
    return document.querySelector("video.html5-main-video") || document.querySelector(".html5-video-player video");
  }

  function getVideoId() {
    const u = new URL(location.href);
    if (u.pathname === "/watch") return u.searchParams.get("v") || "";
    const shorts = u.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{11})/);
    return shorts ? shorts[1] : "";
  }

  function buildUI() {
    const player = getPlayer();
    if (!player) return false;

    if (panel) panel.remove();
    if (overlayEl) overlayEl.remove();
    document.querySelectorAll(".ytdub-modal").forEach((m) => m.remove());

    panel = document.createElement("div");
    panel.className = "ytdub-panel";

    const row = document.createElement("div");
    row.className = "ytdub-row";

    const dubBtn = document.createElement("button");
    dubBtn.className = "ytdub-btn";
    dubBtn.textContent = "YT Dub";
    dubBtn.title = "Завантажити субтитри, перекласти й увімкнути закадровий дубляж";
    dubBtn.onclick = () => startPipeline();

    const settingsBtn = document.createElement("button");
    settingsBtn.className = "ytdub-btn";
    settingsBtn.textContent = "⚙";
    settingsBtn.title = "Налаштування";
    settingsBtn.onclick = () => openSettings();

    stopBtn = document.createElement("button");
    stopBtn.className = "ytdub-btn";
    stopBtn.textContent = "Стоп";
    stopBtn.style.display = "none";
    stopBtn.onclick = () => stopDub();

    row.append(dubBtn, settingsBtn, stopBtn);
    statusEl = document.createElement("div");
    statusEl.className = "ytdub-status";
    panel.append(row, statusEl);
    player.appendChild(panel);

    overlayEl = document.createElement("div");
    overlayEl.className = "ytdub-overlay";
    overlayTr = document.createElement("div");
    overlayTr.className = "ytdub-tr";
    overlayOrig = document.createElement("div");
    overlayOrig.className = "ytdub-orig";
    overlayEl.append(overlayTr, overlayOrig);
    player.appendChild(overlayEl);

    buildModal();
    return true;
  }

  function ensureUI() {
    if (panel && panel.isConnected && getPlayer()) return;
    buildUI();
  }

  function buildModal() {
    modalEl = document.createElement("div");
    modalEl.className = "ytdub-modal";
    modalEl.innerHTML = `
      <div class="ytdub-dialog">
        <h2>YT Dub — налаштування</h2>
        <label for="ytdub-apiKey">OpenRouter API key (зберігається локально в браузері)</label>
        <input id="ytdub-apiKey" type="password" placeholder="sk-or-v1-..." />
        <label for="ytdub-proxy">URL проксі автосубтитрів (HTTPS, обов'язково)</label>
        <input id="ytdub-proxy" type="url" placeholder="https://ваша-адреса.trycloudflare.com" />
        <label for="ytdub-textModel">Текстова модель (переклад)</label>
        <input id="ytdub-textModel" type="text" />
        <label for="ytdub-ttsModel">TTS модель (озвучення)</label>
        <input id="ytdub-ttsModel" type="text" />
        <label for="ytdub-ttsVoice">Голос Gemini TTS</label>
        <select id="ytdub-ttsVoice">
          ${["Zephyr", "Kore", "Puck", "Charon", "Fenrir", "Leda", "Orus", "Aoede"].map((v) => `<option value="${v}">${v}</option>`).join("")}
        </select>
        <label for="ytdub-targetLang">Мова перекладу</label>
        <select id="ytdub-targetLang">
          <option value="uk">Українська (uk)</option>
          <option value="en">English (en)</option>
          <option value="pl">Polski (pl)</option>
          <option value="de">Deutsch (de)</option>
          <option value="es">Español (es)</option>
          <option value="fr">Français (fr)</option>
        </select>
        <label for="ytdub-ttsFormat">Формат аудіо</label>
        <select id="ytdub-ttsFormat">
          <option value="wav">wav (для Gemini TTS)</option>
          <option value="mp3">mp3 (для OpenAI / ElevenLabs)</option>
        </select>
        <label for="ytdub-duckVolume">Гучність оригіналу під час дубляжу: <span id="ytdub-duckVal">15%</span></label>
        <input id="ytdub-duckVolume" type="range" min="0" max="100" />
        <div class="ytdub-check"><input id="ytdub-autoDub" type="checkbox" /><label for="ytdub-autoDub" style="margin:0">Автодубляж при відкритті відео</label></div>
        <div class="ytdub-check"><input id="ytdub-showOrig" type="checkbox" /><label for="ytdub-showOrig" style="margin:0">Показувати оригінальний текст під перекладом</label></div>
        <div class="ytdub-actions">
          <button id="ytdub-testKey" type="button">Перевірити ключ</button>
          <button id="ytdub-close" type="button" class="ytdub-primary">Закрити</button>
        </div>
      </div>
    `;
    document.body.appendChild(modalEl);

    const bind = (id, key, transform = (v) => v) => {
      const input = modalEl.querySelector(`#${id}`);
      input.addEventListener("input", () => {
        cfg[key] = input.type === "checkbox" ? input.checked : transform(input.value);
        saveCfg();
      });
    };
    bind("ytdub-apiKey", "apiKey");
    bind("ytdub-proxy", "subtitlesProxy");
    bind("ytdub-textModel", "textModel");
    bind("ytdub-ttsModel", "ttsModel");
    bind("ytdub-ttsVoice", "ttsVoice");
    bind("ytdub-targetLang", "targetLang");
    bind("ytdub-ttsFormat", "ttsFormat");
    bind("ytdub-duckVolume", "duckVolume", Number);
    bind("ytdub-autoDub", "autoDub");
    bind("ytdub-showOrig", "showOrig");

    modalEl.querySelector("#ytdub-close").onclick = () => modalEl.classList.remove("open");
    modalEl.querySelector("#ytdub-testKey").onclick = () => testApi();
    modalEl.querySelector("#ytdub-duckVolume").addEventListener("input", (e) => {
      modalEl.querySelector("#ytdub-duckVal").textContent = e.target.value + "%";
    });
    modalEl.addEventListener("click", (e) => {
      if (e.target === modalEl) modalEl.classList.remove("open");
    });
    fillSettingsForm();
  }

  function fillSettingsForm() {
    const set = (id, value) => {
      const input = modalEl.querySelector(`#${id}`);
      if (input.type === "checkbox") input.checked = !!value;
      else input.value = value;
    };
    set("ytdub-apiKey", cfg.apiKey);
    set("ytdub-proxy", cfg.subtitlesProxy);
    set("ytdub-textModel", cfg.textModel);
    set("ytdub-ttsModel", cfg.ttsModel);
    set("ytdub-ttsVoice", cfg.ttsVoice);
    set("ytdub-targetLang", cfg.targetLang);
    set("ytdub-ttsFormat", cfg.ttsFormat);
    set("ytdub-duckVolume", cfg.duckVolume);
    set("ytdub-autoDub", cfg.autoDub);
    set("ytdub-showOrig", cfg.showOrig);
    modalEl.querySelector("#ytdub-duckVal").textContent = cfg.duckVolume + "%";
  }

  function openSettings() {
    ensureUI();
    if (!modalEl) return;
    fillSettingsForm();
    modalEl.classList.add("open");
  }

  function parseJsonLoose(raw) {
    const s = String(raw || "").trim();
    const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    return JSON.parse((fenced ? fenced[1] : s).trim());
  }

  async function testApi() {
    if (!cfg.apiKey) return setStatus("Впиши OpenRouter API key", "err");
    setStatus("Перевіряю ключ…");
    try {
      const res = await fetch(`${API_BASE}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          "X-Title": "YT Dub Userscript",
        },
        body: JSON.stringify({
          model: cfg.textModel || DEFAULTS.textModel,
          messages: [{ role: "user", content: "Reply with single word: OK" }],
          max_tokens: 16,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 140)}`);
      setStatus("Ключ і текстова модель працюють!", "ok");
    } catch (err) {
      setStatus(err.message, "err");
    }
  }

  async function startPipeline() {
    ensureUI();
    const video = getVideo();
    const videoId = getVideoId();
    if (!video || !videoId) return setStatus("Відео не знайдено на цій сторінці", "err");
    if (!cfg.apiKey) {
      openSettings();
      return setStatus("Заповни OpenRouter API key у налаштуваннях ⚙", "warn");
    }
    if (!cfg.subtitlesProxy) {
      openSettings();
      return setStatus("Вкажи HTTPS URL проксі субтитрів у налаштуваннях ⚙", "warn");
    }

    const runId = ++state.runId;
    stopDub(true);
    revokeAllAudio();
    state.cues = [];
    state.activeIdx = -1;
    updateOverlay();
    setStatus("Завантажую субтитри…");

    try {
      const base = cfg.subtitlesProxy.trim().replace(/\/+$/, "");
      let protocol = "";
      try {
        protocol = new URL(base).protocol;
      } catch {
        throw new Error("Некоректний URL проксі");
      }
      if (protocol !== "https:") throw new Error("Проксі має бути HTTPS-адресою");

      const url = `${base}/transcript?v=${encodeURIComponent(videoId)}&langs=uk,ru,en`;
      const response = await fetch(url);
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.detail || payload.error || `Проксі повернув HTTP ${response.status}`);
      if (runId !== state.runId) return;

      const rows = Array.isArray(payload.transcript) ? payload.transcript : [];
      const cues = rows
        .map((row) => {
          const start = Number(row.start);
          const duration = Number(row.duration);
          const text = String(row.text || "").replace(/\s+/g, " ").trim();
          return { start, end: start + Math.max(0.6, Number.isFinite(duration) ? duration : 3), text };
        })
        .filter((cue) => Number.isFinite(cue.start) && cue.text);
      if (!cues.length) throw new Error("Проксі не повернув придатних субтитрів для цього відео");

      state.cues = cues.map((cue, i) => ({ i, ...cue, tr: "", audioUrl: "", fetching: false, error: "" }));
      setStatus(`Отримано ${state.cues.length} реплік; перекладаю…`);
      await translateAll(runId);
      if (runId !== state.runId) return;
      if (!state.cues.some((cue) => cue.tr)) return;
      startDub();
      setStatus("Дубляж увімкнено", "ok");
    } catch (err) {
      if (runId === state.runId) setStatus(`Помилка: ${err.message}`, "err");
    }
  }

  async function translateAll(runId) {
    const lang = cfg.targetLang;
    const model = cfg.textModel || DEFAULTS.textModel;
    const todo = state.cues.filter((c) => !c.tr);
    const batchSize = 20;
    let done = state.cues.length - todo.length;

    for (let offset = 0; offset < todo.length; offset += batchSize) {
      if (runId !== state.runId) return;
      const batch = todo.slice(offset, offset + batchSize);
      setStatus(`Переклад ${done}/${state.cues.length}…`);
      const items = batch.map((c) => ({
        i: c.i,
        text: c.text,
        max_chars: Math.max(20, Math.round((c.end - c.start) * 16)),
      }));
      const system = [
        `You are a video dubbing subtitle translator.`,
        `Translate each item's "text" naturally into language code "${lang}".`,
        `Keep each line concise (roughly within "max_chars") so spoken dubbing fits timing.`,
        `Return ONLY valid JSON: {"items":[{"i":<same int>,"t":"<translation>"}]}.`,
      ].join(" ");

      const res = await fetch(`${API_BASE}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          "X-Title": "YT Dub Userscript",
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: 4096,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: system },
            { role: "user", content: JSON.stringify({ target_lang: lang, items }) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${(await res.text()).slice(0, 180)}`);
      const data = await res.json();
      const raw = data.choices?.[0]?.message?.content || "";
      const parsed = parseJsonLoose(raw);
      const list = Array.isArray(parsed?.items) ? parsed.items : Array.isArray(parsed) ? parsed : [];
      for (const it of list) {
        if (it && typeof it.i === "number" && typeof it.t === "string" && state.cues[it.i]) {
          state.cues[it.i].tr = it.t.trim();
        }
      }
      done += batch.length;
    }
    setStatus(`Перекладено ${state.cues.filter((c) => c.tr).length} реплік`, "ok");
  }

  async function fetchTtsForCue(cue) {
    if (!cue || !cue.tr || cue.audioUrl || cue.fetching) return cue?.audioUrl || "";
    cue.fetching = true;
    try {
      const res = await fetch(`${API_BASE}/audio/speech`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          "X-Title": "YT Dub Userscript",
        },
        body: JSON.stringify({
          model: cfg.ttsModel || DEFAULTS.ttsModel,
          input: cue.tr,
          voice: cfg.ttsVoice || "Zephyr",
          response_format: cfg.ttsFormat || "wav",
        }),
      });
      if (!res.ok) throw new Error(`TTS ${res.status}: ${(await res.text()).slice(0, 180)}`);
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const isWav = bytes.length >= 4 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
      const mime = isWav ? "audio/wav" : "audio/mpeg";
      cue.audioUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      return cue.audioUrl;
    } catch (err) {
      cue.error = err.message;
      throw err;
    } finally {
      cue.fetching = false;
    }
  }

  function duckVolume() {
    const video = getVideo();
    if (!video) return;
    video.volume = Math.max(0, Math.min(100, Number(cfg.duckVolume))) / 100;
  }

  function restoreVolume() {
    const video = getVideo();
    if (video) video.volume = state.originalVolume;
  }

  async function playSingleCue(idx) {
    const cue = state.cues[idx];
    if (!cue || !cue.tr) return;
    try {
      const url = await fetchTtsForCue(cue);
      if (!url || !state.dubActive || state.activeIdx !== idx) return;
      state.audio.src = url;
      state.audio.onended = () => restoreVolume();
      duckVolume();
      await state.audio.play();
    } catch (err) {
      setStatus(err.message, "err");
      restoreVolume();
    }
  }

  function prefetchAhead(fromIdx) {
    for (let k = fromIdx; k <= Math.min(state.cues.length - 1, fromIdx + 2); k++) {
      const c = state.cues[k];
      if (c && c.tr && !c.audioUrl && !c.fetching) {
        fetchTtsForCue(c).catch(() => {});
      }
    }
  }

  function updateOverlay() {
    if (!overlayEl) return;
    const cue = state.cues[state.activeIdx];
    if (!state.dubActive || !cue) {
      overlayEl.style.display = "none";
      return;
    }
    overlayEl.style.display = "block";
    overlayTr.textContent = cue.tr || cue.text;
    if (cfg.showOrig && cue.tr) {
      overlayOrig.style.display = "block";
      overlayOrig.textContent = cue.text;
    } else {
      overlayOrig.style.display = "none";
    }
  }

  function tick() {
    const video = getVideo();
    if (!video || !state.cues.length) return;
    const t = video.currentTime;
    const idx = state.cues.findIndex((c) => t >= c.start && t <= c.end + 0.15);
    if (idx !== state.activeIdx) {
      state.activeIdx = idx;
      updateOverlay();
      if (idx >= 0 && !video.paused) {
        prefetchAhead(idx);
        playSingleCue(idx);
      }
    }
  }

  function startDub() {
    if (!state.cues.some((c) => c.tr)) return setStatus("Спочатку переклад", "warn");
    const video = getVideo();
    state.dubActive = true;
    state.originalVolume = video ? video.volume : 1;
    if (stopBtn) stopBtn.style.display = "";
    setStatus("Дубляж активний", "ok");
    clearInterval(state.timer);
    state.timer = setInterval(tick, 180);
    if (video && video.paused) video.play().catch(() => {});
  }

  function stopDub(silent = false) {
    state.dubActive = false;
    clearInterval(state.timer);
    state.timer = null;
    state.audio.pause();
    state.activeIdx = -1;
    restoreVolume();
    updateOverlay();
    if (stopBtn) stopBtn.style.display = "none";
    if (!silent) setStatus("Зупинено");
  }

  function revokeAllAudio() {
    for (const c of state.cues) {
      if (c.audioUrl) URL.revokeObjectURL(c.audioUrl);
    }
  }

  function onVideoChanged() {
    const id = getVideoId();
    if (id === state.videoId) return;
    state.videoId = id;
    state.runId++;
    stopDub(true);
    revokeAllAudio();
    state.cues = [];
    state.activeIdx = -1;
    updateOverlay();
    setStatus("");
    if (id && cfg.autoDub) {
      setTimeout(() => {
        if (getVideoId() === id && cfg.autoDub) startPipeline();
      }, 2500);
    }
  }

  injectStyles();
  ensureUI();
  state.videoId = getVideoId();

  document.addEventListener("yt-navigate-finish", onVideoChanged);

  setInterval(() => {
    ensureUI();
    onVideoChanged();
  }, 1000);

  if (state.videoId && cfg.autoDub) {
    setTimeout(() => startPipeline(), 3000);
  }
})();
