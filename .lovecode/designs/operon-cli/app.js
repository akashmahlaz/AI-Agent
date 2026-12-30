/* operon — a living prototype. arrows walk the night; every control is real. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

  const SCENES = ['home', 'plan', 'work', 'review', 'ship'];
  const PROMPT = 'fix the webhook retry storm';
  const GROW_MS = 8200;

  const META = {
    home: { stage: 'a quiet night', clock: '23:41', note: '→ walks the whole night — or just type', keys: [['⏎', 'plant'], ['→', 'walk through it'], ['⌥R', 'resume']] },
    plan: { stage: 'the shape of it', clock: '23:42', note: 'nothing is written yet', keys: [['⏎', 'plant it'], ['r', 'redraw'], ['esc', 'rethink']] },
    work: { stage: 'growing', clock: '23:44', note: 'you can still steer — nothing is committed', keys: [['␣', 'hurry'], ['⏎', 'look at it'], ['esc', 'back']] },
    review: { stage: 'first light', clock: '06:12', note: 'paper view · three leaves to look at', keys: [['k', 'keep'], ['p', 'prune'], ['esc', 'back']] },
    ship: { stage: 'harvest', clock: '06:12', note: 'the garden remembers', keys: [['⏎', 'start another'], ['o', 'open PR'], ['esc', 'home']] },
  };

  const FILES = [
    {
      name: 'worker.ts',
      note: 'I capped it at ten minutes rather than an hour — Stripe retries a failed event themselves after fifteen, so waiting longer just wastes a slot.',
      lines: [
        { n: 64, t: ' ', s: 'const attempt = job.attemptsMade + 1' },
        { n: 65, t: '-', s: 'const delay = 60_000' },
        { n: 65, t: '+', s: 'const hinted = res.headers.get(\'retry-after\')' },
        { n: 66, t: '+', s: 'const delay = hinted ? Number(hinted) * 1000 : backoff(attempt)' },
        { n: 67, t: ' ', s: '' },
        { n: 68, t: '+', s: 'if (attempt >= MAX_ATTEMPTS) {' },
        { n: 69, t: '+', s: '  await deadLetter(job, \'retry budget spent\')' },
        { n: 70, t: '+', s: '  return' },
        { n: 71, t: '+', s: '}' },
        { n: 72, t: ' ', s: 'await queue.add(job.data, { delay })' },
      ],
    },
    {
      name: 'backoff.ts',
      note: 'Thirty seconds feels slow for a first retry, and that is the point — it gives the receiver room to breathe instead of piling on.',
      lines: [
        { n: 1, t: '+', s: 'const CAP = 600_000' },
        { n: 2, t: '+', s: 'export function backoff(attempt: number) {' },
        { n: 3, t: '+', s: '  const base = 30_000 * 2 ** (attempt - 1)' },
        { n: 4, t: '+', s: '  const jitter = 1 + (Math.random() - 0.5) * 0.4' },
        { n: 5, t: '+', s: '  return Math.min(base, CAP) * jitter' },
        { n: 6, t: '+', s: '}' },
      ],
    },
    {
      name: 'worker.spec.ts',
      note: 'The poison-message test is the one I care about — it fails today, and it is the proof this story is really over.',
      lines: [
        { n: 31, t: ' ', s: 'it(\'waits when the server asks\', async () => {' },
        { n: 32, t: '+', s: '  res.headers.set(\'retry-after\', \'120\')' },
        { n: 33, t: '+', s: '  await run(job)' },
        { n: 34, t: '+', s: '  expect(queue.delay).toBe(120_000)' },
        { n: 35, t: ' ', s: '})' },
        { n: 36, t: '+', s: '' },
        { n: 37, t: '+', s: 'it(\'lets a poison message rest after eight tries\', async () => {' },
        { n: 38, t: '+', s: '  for (let i = 8; i > 0; i--) await fail(job)' },
        { n: 39, t: '+', s: '  expect(delivery.status).toBe(\'dead_lettered\')' },
        { n: 40, t: ' ', s: '})' },
      ],
    },
  ];

  let scene = '';
  let task = PROMPT;
  let lastCommit = '';
  let fileIdx = 0;
  let fileState = FILES.map(() => 'kept');
  let grow = 0, growing = false, speed = 1, prog = 0, lastT = 0, raf = 0;
  let typer = 0, typing = false;

  /* ---------- ink: stamp the two drawings into every plant holder ---------- */
  function injectArt() {
    const plantSvg = $('#tpl-plant').innerHTML;
    const sproutSvg = $('#tpl-sprout').innerHTML;
    $$('.plant[data-art]').forEach((el) => {
      const src = el.dataset.art === 'sprout' ? sproutSvg : plantSvg;
      const mood = el.dataset.mood || 'full';
      const ghost = (mood === 'ghost' || mood === 'grow') ? src.replace('class="art"', 'class="art ghost"') : '';
      el.innerHTML = ghost + src.replace('class="art"', 'class="art grown"') + (mood === 'grow' ? '<div class="front"></div>' : '');
      if (mood === 'ghost') {
        const grown = el.querySelector('.grown');
        if (grown) grown.style.clipPath = 'inset(100% 0 0 0)';
      }
    });
  }

  /* ---------- chrome ---------- */
  function applyMeta(name) {
    const m = META[name];
    $('#stage').textContent = m.stage;
    $('#clock').textContent = m.clock;
    $('#note').textContent = m.note;
    $('#keys').innerHTML = m.keys.map(([k, t]) => `<span><span class="kbd">${k}</span>${t}</span>`).join('');
  }

  function go(name) {
    if (name === scene) return;
    const ae = document.activeElement;
    if (ae && ae.tagName === 'INPUT' && !(name === 'review' && ae.id === 'commit')) ae.blur();
    scene = name;
    document.body.dataset.scene = name;
    $$('.scene').forEach((s) => s.classList.toggle('on', s.id === name));
    applyMeta(name);
    if (name === 'home') startTyping(); else stopTyping();
    if (name === 'work') startWork();
    if (name === 'review') renderReview();
    if (name === 'ship') fillShip();
    placeCaret();
  }

  /* ---------- home: a prompt that writes itself, and waits ---------- */
  const cvs = document.createElement('canvas').getContext('2d');
  function placeCaret() {
    const input = $('#ask'), caret = $('.caret');
    if (!input || !caret) return;
    const cs = getComputedStyle(input);
    cvs.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = cvs.measureText(input.value).width;
    caret.style.left = (input.offsetLeft + w + 2) + 'px';
    caret.style.display = (document.activeElement === input || scene !== 'home') ? 'none' : 'block';
  }
  function stopTyping() { clearTimeout(typer); typer = 0; typing = false; }
  function startTyping() {
    stopTyping();
    const input = $('#ask');
    input.value = '';
    placeCaret();
    let i = 0;
    typing = true;
    const step = () => {
      if (scene !== 'home' || document.activeElement === input || !typing) return;
      input.value = PROMPT.slice(0, ++i);
      placeCaret();
      if (i < PROMPT.length) typer = setTimeout(step, 42 + Math.random() * 78);
    };
    typer = setTimeout(step, 850);
  }

  /* ---------- work: the drawing grows with the work ---------- */
  function setGrow(p) {
    grow = p;
    const plant = $('#workPlant');
    if (plant) {
      const grown = plant.querySelector('.grown');
      const front = plant.querySelector('.front');
      if (grown) grown.style.clipPath = `inset(${((1 - p) * 100).toFixed(2)}% 0 0 0)`;
      if (front) front.style.top = ((1 - p) * 100).toFixed(2) + '%';
      plant.classList.toggle('growing', p > 0.005 && p < 1);
    }
    $$('#stream [data-at]').forEach((el) => {
      const on = p >= parseFloat(el.dataset.at) - 0.004;
      if (on !== el.classList.contains('on')) {
        el.classList.toggle('on', on);
        if (on) reveal(el);
      }
    });
  }
  function reveal(el) {
    if (scene !== 'work') return;
    const s = $('#stream');
    const r = el.getBoundingClientRect(), sr = s.getBoundingClientRect();
    if (r.bottom > sr.bottom - 6) s.scrollTo({ top: s.scrollTop + (r.bottom - sr.bottom) + 22, behavior: 'smooth' });
  }
  function startWork() {
    cancelAnimationFrame(raf);
    prog = 0; speed = 1; lastT = performance.now();
    $('#work').classList.remove('done-on');
    $('#workCap').textContent = 'growing…';
    $('#workTitle').textContent = task;
    $('#note').textContent = META.work.note;
    $('#stream').scrollTop = 0;
    setGrow(0.012);
    growing = true;
    raf = requestAnimationFrame(tick);
  }
  function tick(now) {
    if (!growing) return;
    const dt = Math.min(64, now - lastT);
    lastT = now;
    prog += (dt / GROW_MS) * speed;
    if (prog >= 1) { prog = 1; growing = false; setGrow(1); workDone(); return; }
    setGrow(prog);
    raf = requestAnimationFrame(tick);
  }
  function workDone() {
    $('#work').classList.add('done-on');
    $('#workCap').textContent = 'grown — 43 tests green';
    $('#stage').textContent = 'grown';
    $('#note').textContent = 'it finished — look before you leap';
  }

  /* ---------- review: daylight, and the power to prune ---------- */
  function ensureTabs() {
    const tabs = $('#tabs');
    if (tabs.childElementCount) return;
    FILES.forEach((f, i) => {
      const b = document.createElement('button');
      b.className = 'ft';
      b.type = 'button';
      b.textContent = f.name;
      b.addEventListener('click', () => { fileIdx = i; renderReview(); b.blur(); });
      tabs.appendChild(b);
    });
  }
  function renderReview() {
    ensureTabs();
    const f = FILES[fileIdx], st = fileState[fileIdx];
    const hunk = $('#hunk');
    hunk.classList.toggle('pruned', st === 'pruned');
    hunk.innerHTML = f.lines.map((l) => {
      const cls = l.t === '+' ? 'add' : l.t === '-' ? 'del' : '';
      return `<div class="cl ${cls}"><span class="ln">${l.n}</span><span class="sg">${l.t}</span><span class="tx">${esc(l.s) || ' '}</span></div>`;
    }).join('');
    $('#marginnote').textContent = st === 'pruned'
      ? 'Pruned. It stays exactly as it was — nothing of mine goes in.'
      : f.note;
    $('#hstate').textContent = st === 'pruned' ? 'pruned — stays out of the commit' : 'kept — goes into the commit';
    $('#keepBtn').classList.toggle('on', st === 'kept');
    $('#pruneBtn').classList.toggle('on', st === 'pruned');
    $$('.ft').forEach((b, i) => b.classList.toggle('on', i === fileIdx));
    $('#hcount').textContent = `${fileIdx + 1} of ${FILES.length} leaves`;
    $('#stage').textContent = 'first light · ' + f.name;
  }
  function setHunk(state) { fileState[fileIdx] = state; renderReview(); }
  function commitNow() {
    const raw = $('#commit').value.trim() || 'fix(webhook): honour Retry-After, dead-letter after 8 attempts';
    lastCommit = raw;
    go('ship');
  }

  /* ---------- ship: the ledger answers what you named it ---------- */
  function shortCommit(msg) {
    const m = msg.replace(/^[a-z]+(\([^)]*\))?:\s*/i, '');
    return m.length > 46 ? m.slice(0, 46).replace(/\s+\S*$/, '') + '…' : m;
  }
  function fillShip() {
    $('#rWhat').textContent = task;
    $('#rCommit').textContent = shortCommit(lastCommit || $('#commit').value);
    $('#stage').textContent = 'harvest';
  }

  /* ---------- wiring ---------- */
  function primary() {
    if (scene === 'home') { $('#askForm').requestSubmit(); return; }
    if (scene === 'plan') { go('work'); return; }
    if (scene === 'work') { if (prog >= 1) go('review'); else speed = 4.5; return; }
    if (scene === 'review') { commitNow(); return; }
    if (scene === 'ship') { restart(); return; }
  }
  function back() {
    if (scene === 'plan') go('home');
    else if (scene === 'work') go('plan');
    else if (scene === 'review') go('work');
    else if (scene === 'ship') go('home');
  }
  function restart() {
    stopTyping();
    fileIdx = 0;
    fileState = FILES.map(() => 'kept');
    task = PROMPT;
    $('#commit').value = 'fix(webhook): honour Retry-After, dead-letter after 8 attempts';
    $('#ask').value = '';
    go('home');
  }
  function redraw() {
    const sh = $('.shape');
    if (!sh) return;
    sh.classList.remove('redraw');
    void sh.offsetWidth;
    sh.classList.add('redraw');
    $('#note').textContent = 'redrawn — the shape is still only a sketch';
  }

  function wire() {
    const ask = $('#ask');
    $('#askForm').addEventListener('submit', (e) => {
      e.preventDefault();
      task = ask.value.trim() || PROMPT;
      stopTyping();
      go('plan');
    });
    ask.addEventListener('focus', () => { stopTyping(); placeCaret(); });
    ask.addEventListener('input', placeCaret);
    ask.addEventListener('blur', () => {
      if (!ask.value.trim()) startTyping();
      placeCaret();
    });

    $$('.tr').forEach((b) => b.addEventListener('click', () => {
      task = b.dataset.prompt;
      ask.value = task;
      placeCaret();
      stopTyping();
      setTimeout(() => go('plan'), 240);
      b.blur();
    }));
    $$('.rec').forEach((b) => b.addEventListener('click', () => {
      task = b.dataset.resume;
      ask.value = task;
      placeCaret();
      stopTyping();
      setTimeout(() => go('plan'), 200);
      b.blur();
    }));

    $('#plantIt').addEventListener('click', () => go('work'));
    $('#redraw').addEventListener('click', redraw);
    $('#rethink').addEventListener('click', () => go('home'));
    $('#reviewBtn').addEventListener('click', () => go('review'));
    $('#keepBtn').addEventListener('click', () => setHunk('kept'));
    $('#pruneBtn').addEventListener('click', () => setHunk('pruned'));
    $('#commitBtn').addEventListener('click', commitNow);
    $('#commit').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitNow(); }
    });
    $('#again').addEventListener('click', restart);
    $('#openpr').addEventListener('click', () => {
      const n = $('#note');
      const old = n.textContent;
      n.textContent = 'opening github.com/acme/billing-api/pull/412 …';
      setTimeout(() => { if (scene === 'ship') n.textContent = old; }, 2200);
    });
    $$('.primary,.ghostbtn,.keep,.prune,.rec,.tr,.go').forEach((b) => b.addEventListener('click', () => b.blur()));
    window.addEventListener('resize', placeCaret);
  }

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input') { if (e.key === 'Escape') e.target.blur(); return; }
    if (tag === 'button' && (e.key === 'Enter' || e.key === ' ')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight') { const i = SCENES.indexOf(scene); go(SCENES[Math.min(SCENES.length - 1, i + 1)]); return; }
    if (e.key === 'ArrowLeft') { const i = SCENES.indexOf(scene); go(SCENES[Math.max(0, i - 1)]); return; }
    if (e.key === 'Escape') { back(); return; }
    if (e.key === 'Enter') { e.preventDefault(); primary(); return; }
    if (e.key === ' ') { if (scene === 'work') { e.preventDefault(); speed = 4.5; } return; }
    if (e.key === 'k' && scene === 'review') { setHunk('kept'); return; }
    if (e.key === 'p' && scene === 'review') { setHunk('pruned'); return; }
    if (e.key === 'r' && scene === 'plan') { redraw(); return; }
  });

  injectArt();
  wire();
  go('home');
})();
