// Discord administra el zoom en su WebView. La web conserva el viewport nativo.
const isDiscord = /\.discordsays\.com$/i.test(window.location.hostname || '')
  || /[?&](instance_id|frame_id)=/.test(window.location.search);

if (isDiscord) {
  document.querySelector('meta[name="viewport"]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  const cancel = event => event.preventDefault();

  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, cancel, {passive: false});
  }

  document.addEventListener('touchmove', event => {
    if (event.touches.length > 1) event.preventDefault();
  }, {passive: false});

  window.addEventListener('wheel', event => {
    if (event.ctrlKey) event.preventDefault();
  }, {passive: false});
}
