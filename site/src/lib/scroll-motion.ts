export {};

// Only animate sections entering from below. Nothing waits on JS to become readable.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
if (!reduced.matches && typeof IntersectionObserver !== 'undefined') {
  const observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting, boundingClientRect} of entries) {
      if (!isIntersecting && boundingClientRect.top > 0) continue;
      observer.unobserve(target);
      if (boundingClientRect.top <= 0 || target.matches(':focus-within')) continue;
      target.classList.add('motion-enter');
    }
  });
  for (const element of document.querySelectorAll('[data-motion-reveal]')) {
    if (element.getBoundingClientRect().top >= innerHeight) observer.observe(element);
  }
  reduced.addEventListener('change', () => observer.disconnect(), {once: true});
  window.addEventListener('pagehide', () => observer.disconnect(), {once: true});
}
