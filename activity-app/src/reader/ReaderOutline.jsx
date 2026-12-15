import {useEffect, useId, useRef, useState} from 'react';
import {ChevronDown, List as ListUl} from '@keyline-icons/react';
import './reader-outline.css';

export function ReaderOutline({sections, bodyRef}) {
  const id = useId();
  const panel = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [current, setCurrent] = useState(0);
  const topLevel = sections.reduce((level, section) => Math.min(level, section.level), 3);

  useEffect(() => {
    const headings = Array.from(bodyRef.current.querySelectorAll('[data-reader-section]'));
    if (!headings.length) return;
    // Only compare positions when a heading crosses the visible reading area.
    // Long sections need no scroll-time work between these boundaries.
    const bar = document.querySelector('.doc-topbar');
    let observer;
    let top;
    const update = () => {
      let first = 0;
      let end = headings.length;
      while (first < end) {
        const mid = Math.floor((first + end) / 2);
        if (headings[mid].getBoundingClientRect().top <= top) first = mid + 1;
        else end = mid;
      }
      const atBottom = window.scrollY > 0 && Math.ceil(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight;
      setCurrent(atBottom ? headings.length - 1 : Math.max(0, first - 1));
    };
    const track = () => {
      top = Math.ceil((bar?.getBoundingClientRect().bottom ?? 0) + 22);
      observer?.disconnect();
      observer = new IntersectionObserver(update, {rootMargin: `-${top}px 0px 0px`, threshold: [0, 1]});
      headings.forEach(heading => observer.observe(heading));
    };
    track();
    window.addEventListener('resize', track);
    document.addEventListener('scrollend', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', track);
      document.removeEventListener('scrollend', update);
    };
  }, [sections, bodyRef]);

  function jump(index) {
    const heading = bodyRef.current?.querySelector(`[data-reader-section="${index}"]`);
    if (!heading) return;
    setExpanded(false);
    setCurrent(index);
    // Collapse the in-flow index before measuring the destination on a phone.
    requestAnimationFrame(() => {
      if (!heading.isConnected) return;
      heading.focus({preventScroll: true});
      const nearby = Math.abs(heading.getBoundingClientRect().top) < window.innerHeight;
      const motion = window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
      heading.scrollIntoView({block: 'start', behavior: motion && nearby ? 'smooth' : 'instant'});
    });
  }

  return (
    <nav className="reader-outline" aria-label="En este documento" data-expanded={expanded || undefined}>
      <span className="reader-outline-heading"><ListUl aria-hidden="true" />En este documento</span>
      <button type="button" ref={panel} className="reader-outline-toggle" aria-expanded={expanded}
        aria-controls={id} onClick={() => setExpanded(value => !value)}>
        <ListUl aria-hidden="true" />En este documento<ChevronDown className="reader-outline-chevron" aria-hidden="true" />
      </button>
      <ol id={id} onKeyDown={event => {
        if (event.key === 'Escape' && expanded) {
          setExpanded(false);
          panel.current?.focus();
        }
      }}>
        {sections.map((section, index) => <li key={index} data-nested={section.level > topLevel || undefined}>
          <button type="button" onClick={() => jump(index)} aria-current={index === current ? 'location' : undefined}>
            {section.label}
          </button>
        </li>)}
      </ol>
    </nav>
  );
}
