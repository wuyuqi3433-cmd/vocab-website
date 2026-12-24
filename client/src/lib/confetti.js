import confetti from 'canvas-confetti';

// 克制暖色庆祝纸屑（尊重系统减少动态效果偏好）
export function fireWarmConfetti() {
  if (typeof window === 'undefined') return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  try {
    confetti({
      particleCount: 55,
      spread: 68,
      startVelocity: 32,
      gravity: 0.9,
      scalar: 0.85,
      origin: { y: 0.56 },
      colors: ['#cc785c', '#61892f', '#d4a017', '#e0b73f', '#94b871'],
      disableForReducedMotion: true,
    });
  } catch {
    /* ignore */
  }
}
