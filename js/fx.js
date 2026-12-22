// Motion: milestone confetti, the floating "+25" after a log, haptics.
const canvas = document.getElementById('fx');
const ctx = canvas.getContext('2d');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const COLORS = ['#E0161E', '#FF2D35', '#E6EBF0', '#FFFFFF', '#6F7782'];
let parts = [];
let raf = 0;

function resize() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

export function confetti({ x = innerWidth / 2, y = innerHeight / 2, count = 60, spread = 1, colors = COLORS } = {}) {
  if (reduced.matches) return;
  if (!raf) resize();
  for (let i = 0; i < count; i++) {
    parts.push({
      x, y,
      vx: (Math.random() - 0.5) * 14 * spread,
      vy: -Math.random() * 13 * Math.max(0.8, spread * 0.8) - 3,
      size: 5 + Math.random() * 6,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.35,
      color: colors[(Math.random() * colors.length) | 0],
      round: Math.random() < 0.4,
      life: 0,
      max: 70 + Math.random() * 50,
    });
  }
  if (!raf) raf = requestAnimationFrame(tick);
}

function tick() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.life < p.max);
  for (const p of parts) {
    p.vx *= 0.985;
    p.vy += 0.32;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    p.life++;
    ctx.globalAlpha = Math.max(0, 1 - p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    if (p.round) {
      ctx.beginPath();
      ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  raf = parts.length ? requestAnimationFrame(tick) : 0;
  if (!raf) ctx.clearRect(0, 0, innerWidth, innerHeight);
}

export function floatText(text, x, y) {
  const el = document.createElement('div');
  el.className = 'float-xp';
  el.textContent = text;
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.append(el);
  el.addEventListener('animationend', () => el.remove());
  setTimeout(() => el.remove(), 2000);
}

export const haptic = (ms = 12) => navigator.vibrate?.(ms);
