// Estilos del editor dentro del WebView. Son las reglas de
// activity-app/src/styles.source.css (.document-shell, .doc-title*, .doc-body,
// .checklist, .spoiler, menú "/") con los colores de la paleta nativa
// (src/theme/palette.ts) como variables CSS. Se inyectan como <style> porque el
// CSS de Metro no resuelve url() relativas en los DOM components; las fuentes
// van incrustadas en fonts.generated.ts (regenerar con el script de ese archivo
// si cambia @fontsource-variable).

/** Colores que necesita el editor (subconjunto serializable de Palette). */
export interface EditorColors {
  background: string;
  foreground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  border: string;
  ring: string;
  warning: string;
}

export function editorColorsFrom(palette: EditorColors): EditorColors {
  return {
    background: palette.background,
    foreground: palette.foreground,
    popover: palette.popover,
    popoverForeground: palette.popoverForeground,
    primary: palette.primary,
    primaryForeground: palette.primaryForeground,
    muted: palette.muted,
    mutedForeground: palette.mutedForeground,
    accent: palette.accent,
    accentForeground: palette.accentForeground,
    destructive: palette.destructive,
    border: palette.border,
    ring: palette.ring,
    warning: palette.warning,
  };
}

export function colorVariables(colors: EditorColors, scheme: 'light' | 'dark') {
  return `:root{color-scheme:${scheme};--background:${colors.background};--foreground:${colors.foreground};--popover:${colors.popover};--popover-foreground:${colors.popoverForeground};--primary:${colors.primary};--primary-foreground:${colors.primaryForeground};--muted:${colors.muted};--muted-foreground:${colors.mutedForeground};--accent:${colors.accent};--accent-foreground:${colors.accentForeground};--destructive:${colors.destructive};--border:${colors.border};--ring:${colors.ring};--warning:${colors.warning};}`;
}

export const EDITOR_CSS = `
:root{
  --font-inter:"Inter Variable",-apple-system,system-ui,sans-serif;
  --font-lexend:"Lexend Variable",var(--font-inter);
  --radius-sm:6px;--radius-md:8px;--radius-lg:10px;--radius-xl:14px;--radius-3xl:22px;
  --duration-quick:150ms;--duration-fast:250ms;
  --ease-smooth-out:cubic-bezier(0.22,1,0.36,1);
  --toolbar-space:0px;
}
@media (prefers-reduced-motion: reduce){:root{--duration-quick:0ms;--duration-fast:0ms;}}
*,::before,::after{box-sizing:border-box;}
html,body{margin:0;padding:0;background:var(--background);color:var(--foreground);font-family:var(--font-inter);font-synthesis:none;-webkit-text-size-adjust:100%;-webkit-tap-highlight-color:transparent;}
body{overscroll-behavior-y:contain;}
button,input,textarea{font-family:var(--font-inter);}
::selection{background:color-mix(in oklab,var(--primary) 28%,transparent);}

.document-shell{width:calc(100% - 32px);max-width:690px;margin:0 auto;padding:16px 0 calc(var(--toolbar-space) + 96px);}
.doc-intro{display:grid;align-items:start;}
.doc-meta{margin:0 0 12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--muted-foreground);font-size:13px;line-height:1.45;}
.doc-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:9999px;background:var(--muted);color:var(--foreground);font-size:12px;font-weight:500;white-space:nowrap;}
.doc-title,.doc-description{display:block;width:100%;border:0;background:transparent;padding:0;margin:0;color:inherit;appearance:none;border-radius:var(--radius-sm);resize:none;overflow:hidden;overflow-wrap:anywhere;word-break:break-word;white-space:pre-wrap;field-sizing:content;}
.doc-title{color:var(--foreground);font-family:var(--font-lexend);font-size:28px;font-weight:600;line-height:1.15;letter-spacing:-0.02em;}
.doc-description{margin-top:6px;color:var(--muted-foreground);font-size:16px;line-height:1.5;letter-spacing:-0.01em;}
.doc-title:focus,.doc-description:focus{outline:none;}
.doc-title::placeholder,.doc-description::placeholder{color:var(--muted-foreground);opacity:1;}

.notice{margin-top:16px;padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--muted);color:var(--foreground);font-size:14px;line-height:1.45;}
.notice[data-tone="error"]{border-color:color-mix(in oklab,var(--destructive) 35%,var(--border));background:color-mix(in oklab,var(--destructive) 6%,var(--background));}
.notice[data-tone="muted"]{color:var(--muted-foreground);}

.doc-body{margin-top:36px;color:var(--foreground);font-size:16px;line-height:1.72;outline:none;overflow-wrap:anywhere;word-break:normal;}
.doc-body > :first-child{margin-top:0;}
.doc-body h1{margin:40px 0 12px;font-size:1.55rem;line-height:1.2;font-weight:700;letter-spacing:-0.025em;}
.doc-body h2{margin:36px 0 12px;font-size:1.35rem;line-height:1.25;font-weight:700;letter-spacing:-0.025em;}
.doc-body h3{margin:28px 0 8px;font-size:1.125rem;line-height:1.3;font-weight:650;}
.doc-body p{margin:16px 0;}
.doc-body ul,.doc-body ol{padding-left:1.5em;margin:16px 0 24px;}
.doc-body li{margin:8px 0;}
.doc-body .bardo-list-item{margin:8px 0;}
.doc-body .bardo-list-item ul,.doc-body .bardo-list-item ol{margin:0;}
.doc-body .bardo-list-item li{margin:0;}
.doc-body blockquote{margin:24px 0;padding-left:16px;border-left:2px solid var(--border);color:var(--muted-foreground);}
.doc-body .hr-block{margin:36px 0;}
.doc-body .hr-block hr{border:0;height:1px;background:var(--border);margin:0;}
.doc-body code{font-family:var(--font-inter);font-size:.9em;background:var(--muted);color:var(--foreground);border-radius:var(--radius-md);padding:.125em .375em;}
.doc-body a{color:var(--primary);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;}
.doc-body del,.doc-body s{color:var(--muted-foreground);}
.doc-body pre{width:100%;max-width:100%;margin:24px 0;padding:16px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--muted);color:var(--foreground);font-size:13px;line-height:1.6;font-family:var(--font-inter);white-space:pre-wrap;overflow-wrap:anywhere;overflow:hidden;}
.doc-body pre code{padding:0;background:transparent;color:inherit;font:inherit;}
.doc-body .doc-callout{margin:24px 0;padding:16px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--muted);color:var(--foreground);white-space:pre-wrap;}
.doc-body table{width:100%;table-layout:fixed;border-collapse:collapse;margin:24px 0;font-size:14px;}
.doc-body th,.doc-body td{padding:12px;border:1px solid var(--border);text-align:left;vertical-align:top;overflow-wrap:anywhere;}
.doc-body th{background:var(--muted);font-weight:700;}
.doc-body th p,.doc-body td p{margin:0;}
.doc-body kbd{font-size:.8em;font-family:var(--font-inter);padding:.125em .375em;border:1px solid var(--border);border-bottom-width:2px;border-radius:var(--radius-md);background:var(--muted);}

.checklist-item{position:relative;min-height:40px;padding:8px 0 8px 40px;margin:0;}
.checklist-item.done{color:var(--muted-foreground);text-decoration:line-through;}
.check-control{position:absolute;left:0;top:0;width:40px;height:40px;border:0;padding:0;background:transparent;display:grid;place-items:center;cursor:pointer;color:transparent;border-radius:var(--radius-lg);}
.check-control::before{content:"";position:absolute;width:18px;height:18px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--background);transition:background-color var(--duration-quick) var(--ease-smooth-out),border-color var(--duration-quick) var(--ease-smooth-out);}
.check-control svg{position:relative;z-index:1;width:12px;height:12px;}
.checklist-item.done > .check-control{color:var(--accent-foreground);}
.checklist-item.done > .check-control::before{background:var(--accent);border-color:var(--accent);}
.check-control:disabled{cursor:default;}

.spoiler{margin:24px 0;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--muted);overflow:clip;}
.spoiler > .spoiler-summary{margin:0;min-height:44px;display:flex;align-items:center;gap:8px;padding:0 16px 0 8px;border-bottom:1px solid var(--border);}
.spoiler[data-open="false"] > .spoiler-summary{border-bottom:0;}
.spoiler > .spoiler-content{margin:0;padding:0 16px 8px;}
.spoiler > .spoiler-content[hidden]{display:none;}
.spoiler-toggle{width:44px;height:44px;flex:0 0 auto;display:grid;place-items:center;border:0;padding:0;border-radius:var(--radius-md);background:transparent;color:var(--muted-foreground);cursor:pointer;}
.spoiler-toggle svg{transition:transform var(--duration-fast) var(--ease-smooth-out);}
.spoiler-toggle[aria-expanded="true"] svg{transform:rotate(90deg);}
.spoiler-title-input{flex:1 1 auto;min-width:0;min-height:44px;border:0;padding:0;background:transparent;color:var(--foreground);font-size:17px;font-weight:700;}
.spoiler-title-input:focus{outline:none;}

.voice-note{display:flex;align-items:center;gap:10px;margin:16px 0;padding:10px 14px;border:1px solid var(--border);border-radius:var(--radius-xl);background:var(--muted);color:var(--foreground);font-size:14px;font-weight:500;user-select:none;-webkit-user-select:none;}
.voice-note svg{color:var(--muted-foreground);flex:0 0 auto;}

.editable-body{min-height:45vh;}
.editable-body .block-placeholder-target[placeholder]{position:relative;}
.editable-body .block-placeholder-target[placeholder]::before{content:attr(placeholder);position:absolute;inset-inline-start:0;top:0;color:var(--muted-foreground);opacity:.8;pointer-events:none;user-select:none;-webkit-user-select:none;white-space:nowrap;}
.editable-body [data-slate-placeholder="true"]{color:var(--muted-foreground);opacity:.8 !important;}

.slash-menu{position:fixed;z-index:50;width:288px;max-width:calc(100vw - 16px);border:1px solid var(--border);border-radius:var(--radius-3xl);background:var(--popover);color:var(--popover-foreground);box-shadow:0 10px 30px rgba(0,0,0,.18);overflow:hidden;animation:slash-enter var(--duration-quick) var(--ease-smooth-out) both;}
.slash-menu-scroll{overflow-y:auto;overscroll-behavior:contain;padding:6px;-webkit-overflow-scrolling:touch;}
.slash-item{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:8px 10px;border:0;border-radius:var(--radius-xl);background:transparent;color:var(--foreground);text-align:left;font-size:14px;cursor:pointer;}
.slash-item[aria-selected="true"]{background:var(--accent);color:var(--accent-foreground);font-weight:500;}
.slash-item-icon{display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:var(--radius-md);background:var(--muted);color:var(--muted-foreground);flex:0 0 auto;}
.slash-item-text{display:flex;flex-direction:column;min-width:0;}
.slash-item-label{font-size:13px;font-weight:600;line-height:1.25;}
.slash-item-description{font-size:12px;line-height:1.3;color:var(--muted-foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.slash-item[aria-selected="true"] .slash-item-description{color:inherit;opacity:.8;}
@keyframes slash-enter{from{opacity:0;transform:translateY(4px) scale(.98);}to{opacity:1;transform:none;}}
`;
