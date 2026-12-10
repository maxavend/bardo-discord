import {useLayoutEffect, useRef} from 'react';

// Measure the natural panel. Animate height when its contents change, but follow a
// resized window synchronously so the audio controls always stay under the pointer.
export function VoicePanelSize({children}) {
  const outer = useRef(null);
  const inner = useRef(null);
  useLayoutEffect(() => {
    const frame = outer.current;
    const content = inner.current;
    if (!window.ResizeObserver) return;
    let previousWidth = 0;
    function measure() {
      const width = content.offsetWidth;
      const height = content.offsetHeight;
      if (!width) return;
      frame.dataset.tween = String(width === previousWidth);
      frame.style.height = `${height}px`;
      previousWidth = width;
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return <div ref={outer} className="t-resize voice-panel-size"><div ref={inner} className="flow-root">{children}</div></div>;
}
