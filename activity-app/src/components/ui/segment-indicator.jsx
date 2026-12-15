// Fondo de la opción activa que se desliza entre opciones, como las pestañas
// del hub. Va como primer hijo de un grupo de selección única (botones con
// aria-pressed, pestañas con aria-selected o enlaces con aria-current) y se mide solo: cualquier cambio
// de selección o de tamaño lo reubica, sin que el grupo tenga que avisarle.
import {useLayoutEffect, useRef} from 'react';

const ACTIVE = ':scope > [aria-pressed="true"], :scope > [aria-selected="true"], :scope > [aria-current="page"]';

export function SegmentIndicator() {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const pill = ref.current;
    const group = pill?.parentElement;
    if (!group) return undefined;
    let previous;
    const place = () => {
      const active = group.querySelector(ACTIVE);
      if (!active || !active.offsetWidth) {
        previous = null;
        delete group.dataset.segmentReady;
        delete group.dataset.segmentAnimate;
        return;
      }
      const {offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height} = active;
      const target = `translate(${x}px, ${y}px)`;
      if (previous === active && pill.style.transform === target &&
          pill.offsetWidth === width && pill.offsetHeight === height) return;

      // Capture the current pill even mid-flight. Resize once, then interpolate
      // the transform from its previous bounds. Initial placement and resize snap.
      const animate = previous && previous !== active && !group.closest('[data-keyboard-nav]') &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const from = animate && new DOMMatrixReadOnly(getComputedStyle(pill).transform);
      const oldWidth = pill.offsetWidth;
      const oldHeight = pill.offsetHeight;
      previous = active;
      delete group.dataset.segmentAnimate;
      pill.style.width = `${width}px`;
      pill.style.height = `${height}px`;
      pill.style.borderRadius = getComputedStyle(active).borderTopLeftRadius;
      if (from && oldWidth && oldHeight) {
        pill.style.transform = `translate(${from.e}px, ${from.f}px) scale(${from.a * oldWidth / width}, ${from.d * oldHeight / height})`;
        void pill.offsetWidth;
        group.dataset.segmentAnimate = '';
      }
      pill.style.transform = target;
      group.dataset.segmentReady = '';
    };
    place();
    const attributes = new MutationObserver(place);
    attributes.observe(group, {subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'aria-selected', 'aria-current'], childList: true});
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    size?.observe(group);
    return () => {
      attributes.disconnect();
      size?.disconnect();
      delete group.dataset.segmentReady;
      delete group.dataset.segmentAnimate;
    };
  }, []);

  return <span ref={ref} className="segment-indicator" aria-hidden="true" />;
}
