document.querySelector('#code-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = new FormData(event.target).get('code').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code) location.href = `/transfer#${code}`;
});

// Each bento demo plays once, when most of it is in view. Pointing at a tile replays it.
// Tiles start in their finished state, so nothing is hidden if this script never runs.
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const played = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      target.closest('.tile').classList.add('play');
      played.unobserve(target);
    }
  }, { threshold: 0.6 });
  for (const art of document.querySelectorAll('.tile .art:not(.route-art)')) {
    const tile = art.closest('.tile');
    tile.classList.add('armed');
    played.observe(art);
    tile.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'mouse' || !tile.matches('.play')) return;
      if (tile.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running')) return;
      tile.classList.remove('play');
      tile.getBoundingClientRect(); // applies the removal so the demo restarts
      tile.classList.add('play');
    });
  }

  const loops = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) target.classList.toggle('offscreen', !isIntersecting);
  });
  document.querySelectorAll('.window, .route-art').forEach((loop) => loops.observe(loop));
}

// A working QR code that opens this site on a phone. On localhost it uses the LAN address.
const config = await fetch('/config.json').then((response) => response.json()).catch(() => ({}));
document.querySelector('#site-qr').src = `/qr.svg?text=${encodeURIComponent(config.lanOrigin ?? location.origin)}`;
