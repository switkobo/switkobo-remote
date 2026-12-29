// Requests that bypass WebViewClient cannot use the public-address validator.
for (const name of ['WebSocket', 'WebTransport', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'Worker', 'SharedWorker']) {
  if (name in globalThis) Object.defineProperty(globalThis, name, {value: undefined, configurable: false});
}
// Keep navigator.serviceWorker available for sites that subscribe to its events.
// Native ServiceWorkerController blocks its network, file and content access;
// worker-src 'none' also prevents registrations in intercepted video pages.
