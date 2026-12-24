// 发音引擎（P0-3）：有道真人音频优先，浏览器 speechSynthesis 兜底，支持朗读态订阅驱动音浪动画
export const AUDIO_KEY = 'vocab-audio';
export const AUDIO_DEFAULTS = { accent: 'us', rate: 1, volume: 1, autoPlay: false };

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

export function loadAudioSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(AUDIO_KEY) || 'null') || {};
    return {
      accent: raw.accent === 'uk' ? 'uk' : 'us',
      rate: Math.round(clampNum(raw.rate, 0.6, 1.4, 1) * 10) / 10,
      volume: clampNum(raw.volume, 0, 1, 1),
      autoPlay: !!raw.autoPlay,
    };
  } catch {
    return { ...AUDIO_DEFAULTS };
  }
}

export function saveAudioSettings(settings) {
  try {
    localStorage.setItem(AUDIO_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

let cachedVoice = null;
let currentAudio = null;
let currentSpeaking = null;
let lastSpeak = { text: '', at: 0 };
let warned = false;
const listeners = new Set();

function emitSpeaking(text) {
  currentSpeaking = text;
  listeners.forEach((fn) => fn(text));
}

export function subscribeSpeaking(fn) {
  listeners.add(fn);
  fn(currentSpeaking);
  return () => listeners.delete(fn);
}

export function pickVoice(accent) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  const preferred = accent === 'uk'
    ? ['Daniel', 'Kate', 'Serena', 'Google UK English', 'en-GB']
    : ['Samantha', 'Ava', 'Allison', 'Alex', 'Karen', 'Nicky', 'Google US English'];
  for (const name of preferred) {
    const v = voices.find((x) => x.name.includes(name) || x.lang === name);
    if (v) return v;
  }
  const want = accent === 'uk' ? 'en-GB' : 'en-US';
  return voices.find((v) => v.lang === want) || voices.find((v) => v.lang.startsWith('en') && !v.lang.startsWith('en-CN'));
}

export function refreshVoice(accent) {
  cachedVoice = pickVoice(accent);
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  const initial = loadAudioSettings();
  cachedVoice = pickVoice(initial.accent);
  window.speechSynthesis.onvoiceschanged = () => {
    cachedVoice = pickVoice(loadAudioSettings().accent);
  };
}

export function isSpeakableWord(s) {
  return /^[A-Za-z][A-Za-z'-]{0,63}$/.test(s) && !s.includes(' ');
}

function ttsSpeak(text, settings, opts = {}) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text) {
    if (!opts.silent && !warned && opts.onWarn) {
      warned = true;
      opts.onWarn('当前浏览器不支持语音朗读');
    }
    return;
  }
  try {
    const a = settings || AUDIO_DEFAULTS;
    if (!cachedVoice) cachedVoice = pickVoice(a.accent);
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = a.accent === 'uk' ? 'en-GB' : 'en-US';
    u.rate = a.rate;
    u.volume = a.volume;
    if (cachedVoice) {
      u.voice = cachedVoice;
      u.lang = cachedVoice.lang;
    }
    u.onstart = () => emitSpeaking(text);
    u.onend = () => { if (currentSpeaking === text) emitSpeaking(null); };
    u.onerror = () => {
      if (currentSpeaking === text) emitSpeaking(null);
      if (!opts.silent && !warned && opts.onWarn) {
        warned = true;
        opts.onWarn('语音朗读失败，请检查系统语音设置');
      }
    };
    window.speechSynthesis.speak(u);
  } catch {
    emitSpeaking(null);
  }
}

export function speak(text, opts = {}) {
  const s = String(text || '').trim();
  if (!s) return;
  const now = Date.now();
  if (!opts.force && s === lastSpeak.text && now - lastSpeak.at < 300) return;
  lastSpeak = { text: s, at: now };

  const a = opts.settings || loadAudioSettings();

  if (isSpeakableWord(s) && typeof Audio !== 'undefined') {
    try {
      if (currentAudio) {
        try { currentAudio.pause(); } catch { /* ignore */ }
      }
      const audio = new Audio(`/api/audio/${encodeURIComponent(s)}?type=${a.accent === 'uk' ? 1 : 2}`);
      currentAudio = audio;
      audio.playbackRate = a.rate;
      audio.volume = a.volume;
      let fellBack = false;
      const fallback = () => {
        if (fellBack) return;
        fellBack = true;
        ttsSpeak(s, a, opts);
      };
      audio.onplay = () => emitSpeaking(s);
      audio.onended = () => { if (currentAudio === audio) emitSpeaking(null); };
      audio.onpause = () => { if (currentAudio === audio && currentSpeaking === s) emitSpeaking(null); };
      audio.onerror = fallback;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(fallback);
      return;
    } catch {
      /* fallback to TTS */
    }
  }
  ttsSpeak(s, a, opts);
}
