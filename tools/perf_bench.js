// Замер загрузки и FPS в отдельном окне Chrome (временный профиль). node tools/perf_bench.js <url> <метка> [load|gpu]
// load — только загрузка; gpu — ещё и разбор, сколько видеокарта и процессор тратят на каждый слой сцены
// Нужен Node 22+ (встроенный WebSocket). Пишет result-<метка>.json рядом с собой.
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const [url, label, flag] = process.argv.slice(2);
const exe = process.env.CHROME || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/opt/pw-browsers/chromium'].find((p) => fs.existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOOK = () => {
  let seed = 12345; Math.random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; // облака одинаковы в каждом замере
  const T = (window.__T = { frames: [], cpu: [], calls: [], gl: {}, first: 0, engine: 0, long: [] });
  new PerformanceObserver((l) => l.getEntries().forEach((e) => T.long.push([Math.round(e.startTime), Math.round(e.duration)]))).observe({ type: 'longtask', buffered: true });
  const P = WebGL2RenderingContext.prototype;
  for (const k of ['compileShader', 'linkProgram', 'getProgramInfoLog', 'getShaderInfoLog', 'getProgramParameter', 'getActiveUniform', 'texImage2D', 'texImage3D', 'generateMipmap', 'getUniformLocation', 'getActiveAttrib', 'readPixels']) {
    const o = P[k];
    P[k] = function (...a) { const t = performance.now(), r = o.apply(this, a), g = (T.gl[k] = T.gl[k] || { n: 0, ms: 0 }); g.n++; g.ms += performance.now() - t; return r; };
  }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => raf((ts) => {
    const E = window.pvoEngine;
    if (!E || f !== E._loop) return f(ts);
    const t = performance.now();
    f(ts);
    if (!T.first) T.first = t;
    T.frames.push(t); T.cpu.push(performance.now() - t); T.calls.push(E.renderer.info.render.calls);
  });
};
// Останавливает игру на месте и рисует один и тот же кадр без отдельных слоёв: разница и есть цена слоя
const LAYERS = async () => {
  const e = window.pvoEngine, r = e.renderer, gl = r.getContext(), q = gl.getExtension('EXT_disjoint_timer_query_webgl2'), loop = e._loop;
  e._loop = () => {}; await new Promise((f) => setTimeout(f, 200));
  const once = async (n = 16) => {
    const g = [], c = [];
    for (let i = 0; i < n; i++) {
      await new Promise((f) => setTimeout(f, 12));
      const Q = q && gl.createQuery(); if (Q) gl.beginQuery(q.TIME_ELAPSED_EXT, Q);
      const t = performance.now(); r.render(e.scene, e.camera); c.push(performance.now() - t);
      if (Q) { gl.endQuery(q.TIME_ELAPSED_EXT); gl.flush(); for (let k = 0; k < 60 && !gl.getQueryParameter(Q, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise((f) => setTimeout(f, 2)); g.push(gl.getQueryParameter(Q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(Q); }
    }
    const m = (a) => +(a.sort((x, y) => x - y)[a.length >> 1] || 0).toFixed(2);
    return [m(g), m(c), r.info.render.calls];
  };
  const out = { all: await once() };
  for (const k of ['cloudsGroup', 'cloudShadow', 'atmosphereMesh', 'limbMesh', 'borderGroup', 'terrainDepthMesh', 'baseGroup4', 'baseGroup5', 'midBaseGroup', 'dynamicBaseGroup', 'israelPinnedGroup', 'detailBaseGroup', 'batteryGroup', 'simGroup', 'trailsGroup']) {
    const o = e[k]; if (!o || !o.visible) continue;
    o.visible = false; const v = await once(); o.visible = true; out[k] = v.map((x, i) => +(out.all[i] - x).toFixed(2));
  }
  e._loop = loop; e.lastTs = performance.now(); requestAnimationFrame(e._loop);
  window.__T.frames = []; return out;
};
const STAT = () => {
  const T = window.__T, f = T.frames, d = f.slice(1).map((x, i) => x - f[i]).sort((a, b) => a - b), c = T.cpu.slice().sort((a, b) => a - b), q = (a, p) => +(a[Math.floor(a.length * p)] || 0).toFixed(2);
  const mean = d.reduce((a, b) => a + b, 0) / (d.length || 1);
  const r = { n: d.length, fps: +(1000 / mean).toFixed(1), ms50: q(d, 0.5), ms95: q(d, 0.95), ms99: q(d, 0.99), max: q(d, 0.9999), over50: d.filter((x) => x > 50).length, cpu50: q(c, 0.5), cpu95: q(c, 0.95), calls: q(T.calls.slice().sort((a, b) => a - b), 0.5), tris: window.pvoEngine.renderer.info.render.triangles };
  T.frames = []; T.cpu = []; T.calls = [];
  return r;
};
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pvo-bench-')), port = 9400 + Math.floor(Math.random() * 400);
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--window-size=1920,1080', '--window-position=0,0', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--autoplay-policy=no-user-gesture-required', '--mute-audio', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean), 'about:blank'];
  const out = { url, label, runs: [] };
  const ch = spawn(exe, args, { stdio: 'ignore' });
  let ws, id = 0; const wait = new Map(); const net = {}; const errs = [];
  const send = (method, params = {}) => new Promise((res, rej) => { wait.set(++id, [res, rej]); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (fn, arg) => { const r = await send('Runtime.evaluate', { expression: `(${fn})(${JSON.stringify(arg) || ''})`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  try {
    let page;
    for (let i = 0; i < 60 && !page; i++) { await sleep(250); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
    ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = wait.get(d.id); wait.delete(d.id); d.error ? w[1](new Error(d.error.message)) : w[0](d.result); } else if (d.method === 'Network.loadingFinished') { net.n = (net.n || 0) + 1; net.b = (net.b || 0) + d.params.encodedDataLength; } else if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description?.slice(0, 300)); };
    await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${HOOK})()` });
    const load = async (name, secs) => {
      net.n = net.b = 0; const t0 = Date.now(); await send('Page.navigate', { url }); await sleep(secs * 1000);
      const r = await ev(() => { const T = window.__T, n = performance.getEntriesByType('navigation')[0], f = T.frames; let smooth = 0; for (let i = f.length - 1; i > 0; i--) if (f[i] - f[i - 1] > 100) { smooth = f[i]; break; }
        const tiles = performance.getEntriesByType('resource').filter((e) => /tiles\//.test(e.name)).map((e) => e.responseEnd).sort((a, b) => a - b); const w = performance.getEntriesByType('resource').filter((e) => /\.wav/.test(e.name));
        const freeze = f.slice(1).map((x, i) => x - f[i]).filter((x) => x > 100);
        const c = document.createElement('canvas').getContext('webgl2'), x = c.getExtension('WEBGL_debug_renderer_info');
        return { gpu: x && c.getParameter(x.UNMASKED_RENDERER_WEBGL), par: !!c.getExtension('KHR_parallel_shader_compile'), dpr: devicePixelRatio, size: [innerWidth, innerHeight], dcl: Math.round(n.domContentLoadedEventEnd), firstFrame: Math.round(T.first), lastFreezeEnd: Math.round(smooth), freezeCount: freeze.length, freezeMs: Math.round(freeze.reduce((a, b) => a + b, 0)), longest: Math.round(Math.max(0, ...T.long.map((l) => l[1]))), longSum: T.long.reduce((a, l) => a + l[1], 0), tiles20: Math.round(tiles[19] || 0), tiles100: Math.round(tiles[99] || 0), tileN: tiles.length, blocked: Math.round((T.gl.getProgramInfoLog?.ms || 0) + (T.gl.getProgramParameter?.ms || 0)), wavN: w.length, wavFirst: Math.round(Math.min(...w.map((e) => e.startTime))), gl: Object.fromEntries(Object.entries(T.gl).map(([k, v]) => [k, [v.n, Math.round(v.ms)]])), long: T.long.slice(0, 40) }; });
      out[name] = { ...r, reqs: net.n, mb: +(net.b / 1e6).toFixed(2) }; console.log(name, JSON.stringify(out[name]));
    };
    const L = +process.env.LOAD_S || 15, S = +process.env.SCENE_S || 5;
    await load('cold', L);
    await load('second', Math.min(L, 8));
    if (flag !== 'load') {
      await ev(() => { document.querySelectorAll('button').forEach((b) => { if (/начать|start|играть|play/i.test(b.textContent) && b.offsetParent) window.__startBtn = b; }); const e = window.pvoEngine; e.loadDefaultTemplate(); });
      const only = (process.env.SCENES || '').split(',').filter(Boolean);
      const scene = async (name, fn, settle) => { if (only.length && !only.includes(name)) return; await ev(fn); await sleep(settle * 1000); await ev(STAT); await sleep(S * 1000); out[name] = await ev(STAT); console.log(name, JSON.stringify(out[name])); if (flag === 'gpu') { out[name].layers = await ev(LAYERS); console.log('  слои [мс видеокарты, мс процессора, отрисовок]', JSON.stringify(out[name].layers)); } if (process.env.SHOTS) { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); fs.writeFileSync(path.join(__dirname, `${label}-${name}.jpg`), Buffer.from(s.data, 'base64')); } };
      await scene('overview', () => {}, 4);
      await scene('ground', () => { const e = window.pvoEngine, s = e.systems[0], p = s.launcherPos || s.pos; Object.assign(e.targetCam, { targetX: p.x, targetY: p.y, targetZ: p.z, distance: 0.12, pitch: 0.2 }); }, 6);
      await scene('grad5', () => { const e = window.pvoEngine; e.launchThreatBurst('rocket', 10, 0.45, true); }, 3);
      await scene('strike', () => { const e = window.pvoEngine; e.clearSimulation(); e.launchScenarioSyncStrike(); }, 5);
      await scene('strike2', () => {}, 6);
      await scene('overload', () => { const e = window.pvoEngine; e.clearSimulation(); e.launchScenarioBallisticOverload(); }, 8);
    }
    out.errors = [...new Set(errs)]; console.log('errors', out.errors.length, out.errors.slice(0, 3));
    fs.writeFileSync(path.join(__dirname, `result-${label}.json`), JSON.stringify(out, null, 1));
  } finally { try { await Promise.race([send('Browser.close'), sleep(2000)]); } catch {} ch.kill(); await sleep(800); try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; });
