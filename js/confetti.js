// ============================================================================
// Лёгкий автономный движок конфетти (работает офлайн, 60fps на iPhone 11)
// ============================================================================

const COLORS = ["#ff6b6b", "#feca57", "#48dbfb", "#1dd1a1", "#ff9ff3", "#5f27cd", "#ffffff"];

let particles = [];
let animId = null;

export function launchConfetti(intensity = "normal") {
  const canvas = document.getElementById("confetti-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const count = intensity === "celebration" ? 110 : intensity === "bonus" ? 70 : 38;
  const originY = window.innerHeight * 0.42;

  for (let i = 0; i < count; i++) {
    const angle = (Math.random() * Math.PI * 2);
    const speed = 3 + Math.random() * (intensity === "celebration" ? 9 : 6.5);
    particles.push({
      x: window.innerWidth * (0.3 + Math.random() * 0.4),
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 4,
      size: 5 + Math.random() * 6,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      rotation: Math.random() * 360,
      vr: (Math.random() - 0.5) * 12,
      life: 1,
      decay: 0.012 + Math.random() * 0.012,
    });
  }

  if (animId) return;

  function frame() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    particles = particles.filter((p) => p.life > 0);

    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.22; // гравитация
      p.vx *= 0.99;
      p.rotation += p.vr;
      p.life -= p.decay;

      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.translate(p.x, p.y);
      ctx.rotate((p.rotation * Math.PI) / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 3, p.size, p.size * 0.6);
      ctx.restore();
    }

    if (particles.length > 0) {
      animId = requestAnimationFrame(frame);
    } else {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      animId = null;
    }
  }

  animId = requestAnimationFrame(frame);
}
