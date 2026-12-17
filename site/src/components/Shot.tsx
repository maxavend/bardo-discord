import captureManifest from '@/lib/captures.json';
import type {CSSProperties} from 'react';

type CaptureName = keyof typeof captureManifest.captures;

/** Show the complete Activity screen; use its phone capture under 40rem. */
export function Shot({ name, alt, priority = false }: {
  name: CaptureName; alt: string; priority?: boolean;
}) {
  const capture = captureManifest.captures[name];
  // Native lazy loading skips the hidden theme. Prioritize only the visible hero.
  const pictures = (['light', 'dark'] as const).map(theme => <div key={theme} data-shot-theme={theme} className="shot-loader" style={{
    '--shot-aspect': `${capture[theme].desktop.width} / ${capture[theme].desktop.height}`,
    '--shot-mobile-aspect': `${capture[theme].mobile.width} / ${capture[theme].mobile.height}`,
  } as CSSProperties}>
    <div className="shot-skeleton" aria-hidden="true"><div className="shot-skeleton-nav" /><div className="shot-skeleton-title" /><div className="shot-skeleton-line" /><div className="shot-skeleton-body" /></div>
    <picture className="block">
      <source media="(width < 40rem)" srcSet={capture[theme].mobile.src} width={capture[theme].mobile.width} height={capture[theme].mobile.height} />
      <img
        src={capture[theme].desktop.src}
        width={capture[theme].desktop.width}
        height={capture[theme].desktop.height}
        alt={alt}
        loading="lazy"
        fetchPriority={priority ? 'high' : 'auto'}
        decoding="async"
        className="block h-auto w-full"
      />
    </picture>
    <div data-shot-error hidden>
      <p role="status">La captura no se pudo cargar.</p>
      <button type="button" className="min-h-11 font-semibold text-primary underline underline-offset-4">Reintentar</button>
    </div>
  </div>);
  return (
    <div data-slot="shot" data-capture-revision={captureManifest.source.sha} className="product-window">
      {pictures}
    </div>
  );
}
