export {};

const mobile = matchMedia('(width < 40rem)');
const pulse = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
  for (const entry of entries) entry.target.toggleAttribute('data-pulse', entry.isIntersecting);
});

document.querySelectorAll<HTMLElement>('.shot-loader').forEach(loader => {
  const image = loader.querySelector('img')!;
  const error = loader.querySelector<HTMLElement>('[data-shot-error]')!;
  let revision = 0;
  let retrying = false;

  function update(state: 'loading' | 'loaded' | 'error') {
    revision++;
    loader.dataset.state = state;
    error.hidden = state !== 'error';
    if (state === 'loading') {
      loader.setAttribute('aria-busy', 'true');
      pulse?.observe(loader);
    } else {
      loader.removeAttribute('aria-busy');
      pulse?.unobserve(loader);
      loader.removeAttribute('data-pulse');
      if (retrying && document.activeElement === loader) {
        if (state === 'error') error.querySelector('button')!.focus({preventScroll: true});
        else image.focus({preventScroll: true});
      }
      retrying = false;
    }
  }

  // A resize or retry can replace the selected source while the old one decodes.
  image.addEventListener('load', async () => {
    const current = revision;
    try { await image.decode(); } catch { /* A subsequent load may have superseded this one. */ }
    if (current === revision && image.complete) update(image.naturalWidth ? 'loaded' : 'error');
  });
  image.addEventListener('error', () => update('error'));
  error.querySelector('button')!.addEventListener('click', () => {
    retrying = true;
    loader.tabIndex = image.tabIndex = -1;
    loader.focus({preventScroll: true});
    update('loading');
    image.src = image.src;
  });
  mobile.addEventListener('change', () => {
    if (!image.complete || !image.naturalWidth) update('loading');
  });
  if (image.complete && image.naturalWidth) update('loaded');
  else if (image.complete && image.currentSrc) update('error');
  else update('loading');
});
