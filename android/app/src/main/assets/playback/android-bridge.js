(() => {
  const browserFetch = window.fetch.bind(window);
  const waiting = new Map();
  let sequence = 0;
  // The shared UI treats an access value as a signal to begin polling. The
  // Android bridge is already isolated to this page and uses no helper key.
  localStorage.setItem('remote-access', 'android-local');
  window.phonePlayback.onmessage = ({data}) => {
    const result = JSON.parse(data);
    const reply = waiting.get(result.id);
    if (reply) reply(result);
  };
  window.fetch = (url, options = {}) => {
    if (typeof url !== 'string' || !/^\/api\/[a-z/-]+$/.test(url)) return browserFetch(url, options);
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const {signal} = options;
      const cleanup = () => { waiting.delete(id); signal?.removeEventListener('abort', abort); };
      const abort = () => { cleanup(); reject(new DOMException('Request cancelled', 'AbortError')); };
      if (signal?.aborted) { abort(); return; }
      signal?.addEventListener('abort', abort, {once:true});
      waiting.set(id, result => {
        cleanup();
        resolve(new Response(JSON.stringify(result.body), {status: result.status, headers: {'Content-Type':'application/json'}}));
      });
      try { window.phonePlayback.postMessage(JSON.stringify({id, route:url.slice(5), body:options.body || '{}'})); }
      catch (error) { cleanup(); reject(error); }
    });
  };
})();
