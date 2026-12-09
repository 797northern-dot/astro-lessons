// One seamless star timelapse; the file itself crossfades its end into its start, so native looping has no jump.
const CLIP = "videos/starfield.mp4";

export function startBackground() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  startStars(document.getElementById("stars"), !reduce);
  if (reduce) return;
  startVideos(CLIP);
  bindParallax();
}

function bindParallax() {
  const space = document.querySelector(".space");
  const main = document.getElementById("main");
  if (!space || !main) return;
  let target = 0;
  let current = 0;
  const tick = () => {
    current += (target - current) * 0.08;
    space.style.transform = `translate3d(0, ${current.toFixed(2)}px, 0) scale(1.08)`;
    requestAnimationFrame(tick);
  };
  main.addEventListener("scroll", () => {
    target = Math.max(-48, main.scrollTop * -0.06);
  }, { passive: true });
  requestAnimationFrame(tick);
}

function startVideos(clip) {
  const video = document.getElementById("space-a");
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.loop = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("webkit-playsinline", "");
  video.setAttribute("loop", "");
  video.src = clip;
  video.play().catch(() => {});
  video.classList.add("is-active");

  const unlock = () => {
    video.play().catch(() => {});
    document.removeEventListener("pointerdown", unlock);
  };
  document.addEventListener("pointerdown", unlock);
}

function startStars(canvas, animate) {
  const ctx = canvas.getContext("2d");
  let stars = [];
  let frame = 0;

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, window.innerWidth * dpr);
    canvas.height = Math.max(1, window.innerHeight * dpr);
    const count = Math.round((window.innerWidth * window.innerHeight) / 14000);
    const total = Math.min(170, Math.max(48, count));
    stars = Array.from({ length: total }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: Math.random() * 1.25 + 0.25,
      phase: Math.random() * Math.PI * 2,
      speed: 0.5 + Math.random() * 1.7,
      alpha: 0.35 + Math.random() * 0.6,
    }));
  };

  const draw = (time) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const star of stars) {
      const twinkle = animate ? 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(time * 0.001 * star.speed + star.phase)) : 0.85;
      ctx.beginPath();
      ctx.fillStyle = `rgba(255,255,255,${(star.alpha * twinkle).toFixed(3)})`;
      ctx.arc(star.x * canvas.width, star.y * canvas.height, star.r * Math.min(window.devicePixelRatio || 1, 2), 0, Math.PI * 2);
      ctx.fill();
    }
    if (animate && !document.hidden) frame = requestAnimationFrame(draw);
  };

  resize();
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelAnimationFrame(frame);
    else if (animate) frame = requestAnimationFrame(draw);
  });
  draw(performance.now());
}
