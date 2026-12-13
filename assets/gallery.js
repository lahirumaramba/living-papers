const gridEl = document.getElementById('demo-grid');
const emptyEl = document.getElementById('empty-exhibition');
const pillarButtons = [...document.querySelectorAll('[data-filter-pillar]')];
const modelButtons = [...document.querySelectorAll('[data-filter-model]')];

const state = {
  demos: [],
  pillar: 'all',
  model: 'all'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderDemos() {
  if (!state.demos.length) {
    gridEl.innerHTML = '';
    emptyEl.hidden = false;
    return;
  }

  emptyEl.hidden = true;
  const visible = state.demos.filter((demo) => {
    const pillarOk = state.pillar === 'all' || demo.pillar === state.pillar;
    const modelOk = state.model === 'all' || (demo.models || []).includes(state.model);
    return pillarOk && modelOk;
  });

  if (!visible.length) {
    gridEl.innerHTML = `
      <div class="pillar-item" style="grid-column: 1 / -1; text-align: center; padding: 2.5rem;">
        <p style="margin:0; color: var(--muted);">No demos match that filter yet.</p>
      </div>
    `;
    return;
  }

  gridEl.innerHTML = visible.map((demo) => {
    const href = `./demos/${encodeURIComponent(demo.slug)}/`;
    const thumb = demo.preview
      ? `<img src="${href}${escapeHtml(demo.preview)}" alt="${escapeHtml(demo.title)} preview" loading="lazy" />`
      : `<div class="demo-thumb-fallback">${escapeHtml(demo.year || 'Paper')}</div>`;
    const badges = (demo.models || [])
      .map((m) => `<span class="model-badge">${escapeHtml(m)}</span>`)
      .join('');

    return `
      <a class="demo-card" href="${href}">
        <div class="demo-thumb">${thumb}</div>
        <div class="demo-body">
          <div class="card-meta">
            <span class="mono-tag accent">${escapeHtml(demo.year || '')}</span>
            <span class="mono-tag">${escapeHtml(demo.paperAuthor || '')}</span>
          </div>
          <h3>${escapeHtml(demo.title)}</h3>
          <p>${escapeHtml(demo.summary)}</p>
          <div class="model-badges">${badges}</div>
        </div>
      </a>
    `;
  }).join('');
}

pillarButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    pillarButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.pillar = btn.dataset.filterPillar;
    renderDemos();
  });
});

modelButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    modelButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.model = btn.dataset.filterModel;
    renderDemos();
  });
});

async function loadManifest() {
  try {
    const res = await fetch('./demos/manifest.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.demos = Array.isArray(data.demos) ? data.demos : [];
  } catch (err) {
    console.warn('Could not load demos/manifest.json:', err);
    state.demos = [];
  }
  renderDemos();
}

/* Subtle interactive ambient wave-contour hero background */
function startAmbientHero() {
  const canvas = document.getElementById('ambient-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pointer = { x: 0.65, y: 0.45, tx: 0.65, ty: 0.45 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.tx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    pointer.ty = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  });

  resize();

  function draw(ms) {
    const t = ms * 0.00045;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    pointer.x += (pointer.tx - pointer.x) * 0.05;
    pointer.y += (pointer.ty - pointer.y) * 0.05;

    ctx.clearRect(0, 0, w, h);

    const lines = 20;
    for (let i = 0; i < lines; i++) {
      const ratio = i / (lines - 1);
      const baseY = h * (0.14 + ratio * 0.78);
      ctx.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const nx = x / Math.max(1, w);
        const dx = nx - pointer.x;
        const dy = (baseY / Math.max(1, h)) - pointer.y;
        const dist = Math.hypot(dx, dy);
        const ripple = Math.sin(dist * 16 - t * 4.2) * Math.exp(-dist * 2.8) * 26;
        const drift = Math.sin(nx * 5.2 + t * 1.4 + i * 0.35) * 14
                    + Math.cos(nx * 2.7 - t * 0.9 + i * 0.2) * 8;
        const y = baseY + drift + ripple;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const alpha = 0.06 + Math.sin(ratio * Math.PI) * 0.16;
      ctx.strokeStyle = i % 3 === 0
        ? `rgba(232, 184, 109, ${alpha.toFixed(3)})`
        : `rgba(124, 196, 250, ${(alpha * 0.72).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    if (!reducedMotion) {
      requestAnimationFrame(draw);
    }
  }

  requestAnimationFrame(draw);
}

loadManifest();
startAmbientHero();
