import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-500-italic.css';
import '@fontsource/zcool-xiaowei/chinese-simplified-400.css';
import './style.css';

import { SoundEngine } from './audio';
import { ChristmasScene } from './scene';
import {
  loadWishes,
  makeId,
  MAX_NAME_LENGTH,
  MAX_WISHES,
  MAX_WISH_LENGTH,
  saveWishes,
  WISH_COLORS,
  type Wish,
  type WishColorKey,
} from './wishes';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const app = byId<HTMLDivElement>('app');
const stage = byId<HTMLDivElement>('stage');
const canvas = byId<HTMLCanvasElement>('scene');
const fallback = byId<HTMLDivElement>('fallback');
const loader = byId<HTMLDivElement>('loader');

const wishBtn = byId<HTMLButtonElement>('wishBtn');
const finaleBtn = byId<HTMLButtonElement>('finaleBtn');
const soundToggle = byId<HTMLButtonElement>('soundToggle');
const fullscreenToggle = byId<HTMLButtonElement>('fullscreenToggle');
const wishCounter = byId<HTMLDivElement>('wishCounter');
const wishCountEl = byId<HTMLElement>('wishCount');
const wishNote = byId<HTMLDivElement>('wishNote');
const wishNoteText = byId<HTMLParagraphElement>('wishNoteText');
const toast = byId<HTMLDivElement>('toast');

const wishDialog = byId<HTMLDialogElement>('wishDialog');
const wishForm = byId<HTMLFormElement>('wishForm');
const wishClose = byId<HTMLButtonElement>('wishClose');
const wishName = byId<HTMLInputElement>('wishName');
const wishText = byId<HTMLTextAreaElement>('wishText');
const wishCharCount = byId<HTMLSpanElement>('wishCharCount');
const wishError = byId<HTMLParagraphElement>('wishError');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const audio = new SoundEngine();

let scene: ChristmasScene | null = null;
let wishes: Wish[] = loadWishes();
let finaleBusy = false;
let finaleTimer = 0;
let toastTimer = 0;

// ────────────────────────────────────────────────────────────── toast ──

function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 3400);
}

// ──────────────────────────────────────────────────────── wish journal ──

function updateWishUi(latest?: Wish): void {
  wishCountEl.textContent = String(wishes.length);
  wishCounter.setAttribute(
    'aria-label',
    wishes.length > 0 ? `已点亮 ${wishes.length} 个心愿` : '还没有点亮心愿',
  );

  const current = latest ?? wishes[wishes.length - 1];
  if (!current) {
    wishNote.hidden = true;
    wishNoteText.replaceChildren();
    return;
  }

  wishNoteText.replaceChildren();
  const quote = document.createElement('span');
  quote.className = 'wish-note__text';
  quote.textContent = `“${current.text}”`;
  wishNoteText.append(quote);
  if (current.name) {
    const author = document.createElement('span');
    author.className = 'wish-note__by';
    author.textContent = ` — ${current.name}`;
    wishNoteText.append(author);
  }
  wishNote.hidden = false;
  if (latest) {
    wishNote.classList.remove('is-fresh');
    void wishNote.offsetWidth;
    wishNote.classList.add('is-fresh');
  }
}

function clearWishError(): void {
  wishError.hidden = true;
  wishText.classList.remove('is-invalid');
  wishText.removeAttribute('aria-invalid');
}

function openWishDialog(): void {
  if (wishDialog.open) return;
  clearWishError();
  wishText.value = '';
  wishCharCount.textContent = `0 / ${MAX_WISH_LENGTH}`;
  wishForm.classList.remove('shake');
  if (!wishDialog.showModal) {
    // Very old browsers: fall back to a prompt-free simple flow.
    showToast('当前浏览器版本过旧，暂时无法打开许愿卡');
    return;
  }
  wishDialog.showModal();
  window.setTimeout(() => {
    if (wishDialog.open) wishText.focus({ preventScroll: true });
  }, reducedMotion ? 0 : 120);
}

function submitWish(): void {
  const text = wishText.value.replace(/\s+/g, ' ').trim();
  if (!text) {
    wishError.hidden = false;
    wishText.classList.add('is-invalid');
    wishText.setAttribute('aria-invalid', 'true');
    wishForm.classList.remove('shake');
    void wishForm.offsetWidth;
    wishForm.classList.add('shake');
    wishText.focus({ preventScroll: true });
    return;
  }

  const name = wishName.value.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
  const colorValue = new FormData(wishForm).get('color');
  const color: WishColorKey =
    typeof colorValue === 'string' && colorValue in WISH_COLORS
      ? (colorValue as WishColorKey)
      : 'gold';

  const wish: Wish = {
    id: makeId(),
    name,
    text: text.slice(0, MAX_WISH_LENGTH),
    color,
    createdAt: Date.now(),
  };

  wishes.push(wish);
  if (wishes.length > MAX_WISHES) wishes = wishes.slice(-MAX_WISHES);
  saveWishes(wishes);

  if (wishDialog.open) wishDialog.close();
  updateWishUi(wish);
  scene?.addWishStar({ id: wish.id, color: WISH_COLORS[wish.color].hex });
  audio.playWish();
  showToast('心愿已挂上圣诞树，正在发光 ✦');
}

// ───────────────────────────────────────────────────────────── finale ──

function runFinale(fromStar = false): void {
  if (finaleBusy) return;
  const sceneAccepted = scene ? scene.triggerFinale() : true;
  if (!sceneAccepted) return;

  finaleBusy = true;
  audio.playFinale();
  finaleBtn.classList.add('is-busy');
  if (!scene) showToast('星愿烟花，为你绽放 ✦');

  window.clearTimeout(finaleTimer);
  finaleTimer = window.setTimeout(() => {
    finaleBusy = false;
    finaleBtn.classList.remove('is-busy');
  }, reducedMotion ? 900 : 1550);

  void fromStar;
}

// ────────────────────────────────────────────────────────────── audio ──

function updateSoundUi(): void {
  const on = audio.isMusicOn;
  soundToggle.setAttribute('aria-pressed', String(on));
  const label = on ? '关闭背景音乐' : '开启背景音乐';
  soundToggle.setAttribute('aria-label', label);
  soundToggle.title = on ? '关闭音乐' : '开启音乐';
  soundToggle.classList.toggle('is-playing', on);
}

async function toggleSound(): Promise<void> {
  const next = soundToggle.getAttribute('aria-pressed') !== 'true';
  let ok = false;
  try {
    ok = await audio.setMusic(next);
  } catch {
    ok = false;
  }
  if (!ok) {
    showToast('当前浏览器无法播放音频');
    return;
  }
  updateSoundUi();
  showToast(audio.isMusicOn ? '音乐已开启 · 愿今夜温暖相伴' : '背景音乐已关闭');
}

// ─────────────────────────────────────────────────────────── fullscreen ──

function updateFullscreenUi(): void {
  const isFull = Boolean(document.fullscreenElement);
  document.body.classList.toggle('is-fullscreen', isFull);
  fullscreenToggle.setAttribute('aria-label', isFull ? '退出全屏' : '进入全屏');
  fullscreenToggle.title = isFull ? '退出全屏' : '全屏';
}

async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else {
      await document.documentElement.requestFullscreen();
    }
  } catch {
    showToast('当前环境不支持全屏');
  }
}

// ─────────────────────────────────────────────────────────────── boot ──

function bootScene(): void {
  try {
    scene = new ChristmasScene(canvas, stage, {
      onOrnament: (event) => audio.playChime(event.note),
      onTreePulse: () => audio.playTreePulse(),
      onStar: () => runFinale(true),
    });
    scene.syncWishes(
      wishes.map((w) => ({ id: w.id, color: WISH_COLORS[w.color].hex })),
    );
  } catch (error) {
    console.warn('[Noël] WebGL scene could not start, showing the illustrated fallback.', error);
    scene = null;
    fallback.hidden = false;
    canvas.hidden = true;
    stage.classList.add('is-fallback');
    app.classList.add('no-webgl');
    wishBtn.disabled = false;
    finaleBtn.disabled = false;
  }

  // Opt-in debugging handle for local QA (?debug=1); never exposed by default.
  if (new URLSearchParams(window.location.search).has('debug')) {
    (window as unknown as Record<string, unknown>).__noel = {
      getScene: () => scene,
      audio,
      getWishes: () => wishes,
    };
  }
}

function wireUi(): void {
  wishBtn.addEventListener('click', openWishDialog);
  wishClose.addEventListener('click', () => wishDialog.close());

  wishDialog.addEventListener('click', (event) => {
    if (event.target === wishDialog) wishDialog.close();
  });

  wishDialog.addEventListener('close', () => {
    wishBtn.focus({ preventScroll: true });
  });

  wishForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitWish();
  });

  wishText.addEventListener('input', () => {
    const len = Array.from(wishText.value).length;
    wishCharCount.textContent = `${len} / ${MAX_WISH_LENGTH}`;
    if (!wishError.hidden) clearWishError();
  });

  wishName.addEventListener('input', () => {
    const clean = wishName.value.replace(/[\r\n]/g, '');
    if (clean !== wishName.value) wishName.value = clean;
  });

  finaleBtn.addEventListener('click', () => runFinale(false));

  soundToggle.addEventListener('click', () => {
    void toggleSound();
  });

  if (!audio.supported) {
    soundToggle.hidden = true;
  }

  if (document.fullscreenEnabled) {
    fullscreenToggle.addEventListener('click', () => {
      void toggleFullscreen();
    });
    document.addEventListener('fullscreenchange', updateFullscreenUi);
  } else {
    fullscreenToggle.hidden = true;
  }

  // Handy shortcuts for desktop visitors (ignored while typing).
  window.addEventListener('keydown', (event) => {
    if (wishDialog.open || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target.tagName)) return;
    if (event.key === 'w' || event.key === 'W') {
      openWishDialog();
    } else if (event.key === 'f' || event.key === 'F') {
      runFinale(false);
    } else if (event.key === 'm' || event.key === 'M') {
      void toggleSound();
    }
  });

  window.addEventListener('beforeunload', () => {
    scene?.dispose();
    audio.dispose();
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function reveal(): Promise<void> {
  const minShow = reducedMotion ? 40 : 650;
  const started = performance.now();

  try {
    await Promise.race([document.fonts.ready, wait(1100)]);
  } catch {
    /* fonts failing must never block the tree */
  }
  const elapsed = performance.now() - started;
  if (elapsed < minShow) await wait(minShow - elapsed);

  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

  loader.classList.add('is-hidden');
  app.classList.add('is-ready');
  scene?.startIntro();
  window.setTimeout(() => loader.remove(), 1100);
}

bootScene();
updateWishUi();
wireUi();
void reveal();

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    scene?.dispose();
    audio.dispose();
  });
}
