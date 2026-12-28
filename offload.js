// Тяжёлый расчёт в отдельном потоке: страница не замирает, пока он идёт.
// fn — чистая функция без внешних ссылок (её текст уходит в поток), args — простые данные, результат — Uint8Array.
// Потоки недоступны — расчёт идёт на месте, как раньше.
(function () {
  window.offload = (fn, args, done) => {
    const here = () => done(fn(...args));
    let w, url;
    try {
      url = URL.createObjectURL(new Blob([`onmessage = (e) => { const r = (${fn})(...e.data); postMessage(r, [r.buffer]); }`], { type: 'text/javascript' }));
      w = new Worker(url);
    } catch (_) { here(); return; }
    const end = () => { w.terminate(); URL.revokeObjectURL(url); };
    w.onmessage = (e) => { end(); done(e.data); };
    w.onerror = (e) => { e.preventDefault(); end(); here(); };
    w.postMessage(args);
  };
})();
