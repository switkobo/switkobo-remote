(() => {
  if (window !== window.top) return;
  const bridge = window.cinejoyStreamRequest;
  const fetchInPage = window.fetch.bind(window);
  const waiting = new Map();
  let nextId = 0;

  bridge.onmessage = ({data}) => {
    const result = JSON.parse(data);
    waiting.get(result.id)?.(result);
  };

  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    const method = options?.method ?? (input instanceof Request ? input.method : 'GET');
    if (url.href !== 'https://api2.wing.st/g' || method.toUpperCase() !== 'POST') {
      return fetchInPage(input, options);
    }
    const request = new Request(input, options);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (!bytes.length || bytes.length > 2048) throw new TypeError('Invalid stream request');
    const body = btoa(String.fromCharCode(...bytes));
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      const signal = request.signal;
      if (signal.aborted) return reject(signal.reason);
      const cleanup = () => { waiting.delete(id); clearTimeout(timer); signal.removeEventListener('abort', abort); };
      const abort = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(() => { cleanup(); reject(new TypeError('Stream request timed out')); }, 18000);
      waiting.set(id, ({status, body, contentType}) => {
        cleanup();
        const data = [204, 205, 304].includes(status) ? null : Uint8Array.from(atob(body), char => char.charCodeAt(0));
        resolve(new Response(data, {status, headers:{'content-type':contentType || 'application/octet-stream'}}));
      });
      signal.addEventListener('abort', abort, {once:true});
      try { bridge.postMessage(JSON.stringify({id, body})); }
      catch (error) { cleanup(); reject(error); }
    });
  };
})();
