const CLIPS = ["videos/cosmic-web.mp4", "videos/nebula.mp4", "videos/galaxy.mp4"];

export function startBackground() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  startStars(document.getElementById("stars"), !reduce);
  if (reduce) return;
  startVideos(CLIPS);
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

function startVideos(clips) {
  const first = document.getElementById("space-a");
  const second = document.getElementById("space-b");
  for (const video of [first, second]) {
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
  }
  let active = first;
  let idle = second;
  let index = 0;

  const playClip = (video, src) => {
    if (video.getAttribute("src") !== src) video.src = src;
    video.currentTime = 0;
    return video.play().catch(() => {});
  };

  const onTime = (event) => {
    const video = event.target;
    if (video !== active || !video.duration || video.dataset.handoff === "1") return;
    if (video.duration - video.currentTime > 1.15) return;
    video.dataset.handoff = "1";
    index = (index + 1) % clips.length;
    const outgoing = active;
    const incoming = idle;
    incoming.dataset.handoff = "";
    playClip(incoming, clips[index]);
    requestAnimationFrame(() => incoming.classList.add("is-active"));
    active = incoming;
    idle = outgoing;
    window.setTimeout(() => {
      outgoing.classList.remove("is-active");
      outgoing.pause();
    }, 1100);
  };

  first.addEventListener("timeupdate", onTime);
  second.addEventListener("timeupdate", onTime);
  playClip(active, clips[0]);
  active.classList.add("is-active");

  const unlock = () => {
    active.play().catch(() => {});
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
