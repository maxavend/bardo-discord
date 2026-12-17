import {privateSpace, personalWorkspace, workspaceReadOnly} from './private-workspace.js';
import {parseRoute} from './app-route.js';
import {ReaderOutline} from './reader/ReaderOutline.jsx';
import {loadEditor, loadKanban, loadPlanner, listenForRouteIntent} from './route-modules.js';
import { OverlayScrollArea } from "@/components/ui/scroll-area";
import {lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {LoadingSkeleton, ModuleSkeleton} from './loading/LoadingSkeleton.jsx';
import {ModuleEntry} from './loading/ModuleEntry.jsx';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { IconButton } from '@/components/ui/icon-button.jsx';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import {Collapsible} from '@animate-ui/react/primitives/base-ui/collapsible';
import {useIsPresent} from 'motion/react';
import {SearchField} from '@/components/search-field.jsx';
import {ListItem, ListItemDate} from '@/components/list-item.jsx';
import {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
} from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { toast } from '@/lib/toast';
import { Toaster } from '@/components/ui/toaster';
import { useTheme } from '@/lib/theme';
import {MoonIcon, SunIcon} from '@/components/ui/animated-icons';
import {useIconAnimation} from '@/components/ui/animated-icons/use-icon-animation.js';
import {
  Archive,
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  File,
  FileArrowUp as FileArrowUp,
  FileText,
  Unlink as LinkSlash,
  Search as Magnifier,
  Plus,
  TriangleAlert as TriangleExclamation,
  Link,
  Send as PaperPlane,
  FolderArrowRight as FolderArrowRight,
  Lock,
  Upload,
  Users as Persons,
} from '@keyline-icons/react';
import {BookOpen as ReadingIcon, Pen as DraftIcon} from '@keyline-icons/react/duotone';
import { ExternalLink as ArrowUpRightFromSquare, EllipsisVertical, Pencil, Trash2 as TrashBin } from '@keyline-icons/react/shadcn';
import {convertDocumentFile} from './production-import-normalizer.js';
import {htmlToMarkdown, markdownToHtml} from './editor/bardo-markdown.js';
import {DOCS_KEYS, scopedDocsKey} from './docs-storage.js';
import {checklistItems, documentPlainText, filterDocumentsByQuery, isEmptyDocSnapshot} from './docs-text.js';
import {documentVisibility} from './docs-visibility.js';
import {useDocumentHistory} from './use-document-history.js';
import {copyTextToClipboard} from './docs-clipboard.js';
import {shareBardoLinkWithFeedback} from './share-link.js';
import {SPACES, canEditDoc, canManageDoc, docRole, docSpace, docSpaceNote, docsInSpace, isPersonalDoc, isSharedWithMe, libraryHashFor} from './doc-space.js';
import {MoveToChannelDialog, PersonalShareDialog} from './PersonalShareDialog.jsx';
import {openExternalUrl} from './discord-links.js';
import {AGENDA_DOC_ORIGIN, buildMinutesCopy, buildMinutesDoc, minutesContentHash, planMinutesSave} from './planner/minutes-doc.js';
import {Home} from './Home.jsx';
import {HUB_MODULES, ModuleBar, ModuleTabs, moduleForRoute, routeShowsHubBar} from './ModuleHub.jsx';
import {WorkspaceName} from './WorkspaceName.jsx';
import {UserMenu} from './UserMenu.jsx';
import {SegmentIndicator} from '@/components/ui/segment-indicator';
import {isPlannerRemoteEnabled} from './planner/planner-sync.js';
import {isVoiceNoteId} from './voice/document-voice-reference.js';
import {usePersonalRecorder} from './planner/use-personal-recorder.jsx';
import {getStartModulePreference, lastModuleHash, rememberLastModule, reportDetectedTimeZone} from './settings/settings-client.js';

const BardoEditor = lazy(() => loadEditor().then(module => ({default: module.BardoEditor})));
const PlannerModule = lazy(() => loadPlanner().then(module => ({default: module.PlannerModule})));
const KanbanModule = lazy(loadKanban);

const SettingsDialog = lazy(() => import('./settings/SettingsDialog.jsx'));
export {applyDiscordTheme, collectDiscordThemeDiagnostics, resolveDiscordTheme} from './discord-theme.js';

// Claves por servidor + canal (ver docs-storage.js): nada de un canal aparece en otro.
const storeKey = () => scopedDocsKey(DOCS_KEYS.store);
const draftKey = () => scopedDocsKey(DOCS_KEYS.draft);
const lastOpenedKey = () => scopedDocsKey(DOCS_KEYS.lastOpened);
// Copia de seguridad de la edición en curso (se escribe mientras se tipea).
const journalKey = () => scopedDocsKey(DOCS_KEYS.journal);
// Huella de la última acta generada por documento (para detectar ediciones).
const minutesHashesKey = () => scopedDocsKey(DOCS_KEYS.minutesHashes);

function readMinutesHash(docId) {
  try {
    return JSON.parse(localStorage.getItem(minutesHashesKey()) || '{}')?.[docId] || null;
  } catch {
    return null;
  }
}

function rememberMinutesHash(docId, hash) {
  try {
    const all = JSON.parse(localStorage.getItem(minutesHashesKey()) || '{}') || {};
    all[docId] = hash;
    localStorage.setItem(minutesHashesKey(), JSON.stringify(all));
  } catch {}
}
const STORE_VERSION = 1;


function stripHtml(value = '') {
  // Documento inerte: el HTML nunca se ejecuta (ni `onerror` en imágenes).
  const parsed = new DOMParser().parseFromString(String(value), 'text/html');
  return (parsed.body.textContent || '').replace(/\s+/g, ' ').trim();
}

function normalizeUrl(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return `https://${value}`;
}

function sanitizedDocument(html = '') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<body>${html}</body>`, 'text/html');
  const allowed = new Set([
    'P', 'H1', 'H2', 'H3', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL',
    'CODE', 'PRE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'A',
    'DETAILS', 'SUMMARY', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
    'BR', 'SPAN', 'KBD'
  ]);
  const classes = new Set(['checklist', 'done', 'spoiler', 'doc-callout']);
  [...doc.body.querySelectorAll('*')].forEach(el => {
    if (el.tagName === 'BARDO-VOICE-NOTE') {
      const id = el.getAttribute('data-note-id');
      const name = el.textContent.trim().slice(0, 120) || 'Nota de voz';
      const replacement = isVoiceNoteId(id) ? doc.createElement('bardo-voice-note') : doc.createTextNode(name);
      if (replacement.nodeType === 1) {
        replacement.setAttribute('data-note-id', id);
        replacement.textContent = name;
      }
      el.replaceWith(replacement);
      return;
    }
    if (!allowed.has(el.tagName)) {
      el.replaceWith(...el.childNodes);
      return;
    }
    [...el.attributes].forEach(attr => {
      if (attr.name === 'href' && el.tagName === 'A') return;
      if (attr.name === 'start' && el.tagName === 'OL' && /^\d{1,9}$/.test(attr.value)) return;
      if (attr.name === 'class') return;
      el.removeAttribute(attr.name);
    });
    if (el.hasAttribute('class')) {
      const keep = [...el.classList].filter(c => classes.has(c) || (el.tagName === 'CODE' && /^language-[\w+#.-]+$/.test(c)));
      if (keep.length) el.className = keep.join(' ');
      else el.removeAttribute('class');
    }
    if (el.tagName === 'A') {
      const href = normalizeUrl(el.getAttribute('href') || '');
      if (!href || !/^(https?:\/\/|mailto:|tel:)/i.test(href)) {
        el.removeAttribute('href');
      } else {
        el.setAttribute('href', href);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noreferrer');
      }
    }
  });
  doc.body.querySelectorAll('.check-control').forEach(el => el.remove());
  return doc;
}

const sanitizeRichHtml = html => sanitizedDocument(html).body.innerHTML;

function cleanEditorHtml(container) {
  if (!container) return '';
  const clone = container.cloneNode(true);
  clone.querySelectorAll('.check-control').forEach(el => el.remove());
  clone.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  return sanitizeRichHtml(clone.innerHTML);
}


// `readOnly`: quien solo puede leer ve el estado de cada tarea, sin poder marcarla.
function prepareReader(html = '', {readOnly = false} = {}) {
  const doc = sanitizedDocument(html);
  doc.body.querySelectorAll('ul.checklist > li').forEach(li => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'check-control';
    if (readOnly) button.disabled = true;
    button.setAttribute('aria-label', li.classList.contains('done') ? 'Marcar como pendiente' : 'Marcar como completado');
    button.setAttribute('aria-pressed', li.classList.contains('done') ? 'true' : 'false');
    button.innerHTML = '<span aria-hidden="true">✓</span>';
    li.prepend(button);
  });
  const headings = Array.from(doc.body.querySelectorAll('h1, h2, h3'))
    .filter(node => node.textContent.trim() && !node.closest('details, blockquote, table'));
  const sections = headings.length < 3 ? [] : headings.map((node, index) => {
    node.dataset.readerSection = String(index);
    node.tabIndex = -1;
    return {label: node.textContent.trim(), level: Number(node.tagName.slice(1))};
  });
  return {markup: {__html: doc.body.innerHTML}, sections};
}

function changeActorName(doc) {
  return doc?.updatedByName || doc?.createdByName;
}

function documentAuthorName(doc) {
  return doc.createdByName || doc.updatedByName;
}

const changeDateFormat = new Intl.DateTimeFormat('es-CL', {
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  day: '2-digit', month: '2-digit', year: 'numeric',
});

function formatChangeTime(doc) {
  const stamp = new Date(doc?.updatedAt || doc?.createdAt || Date.now()).getTime();
  if (!Number.isFinite(stamp)) return 'ahora';
  const diff = Math.max(0, Date.now() - stamp);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return 'ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours === 1 ? '1 hora' : `${hours} horas`}`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days === 1 ? '1 día' : `${days} días`}`;

  const parts = changeDateFormat.formatToParts(stamp);
  const value = type => parts.find(part => part.type === type)?.value || '';
  return `a las ${value('hour')}:${value('minute')} del ${value('day')}/${value('month')}/${value('year')}`;
}

function currentEditorName() {
  const user = window.__BARDO_USER__;
  return user?.global_name || user?.username || null;
}

function markdownFromHtml(html = '') {
  return htmlToMarkdown(sanitizeRichHtml(html));
}

/** Descarga local (solo fuera de Discord, donde no hay enlace firmado del servidor). */
function downloadFile(filename, mime, content) {
  const blob = new Blob([content], {type: mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function documentMarkdown(doc) {
  return `# ${doc?.title || 'Sin título'}\n\n${doc?.description ? `${doc.description}\n\n` : ''}${markdownFromHtml(doc?.body || '')}`;
}

function documentFileStem(doc) {
  return doc?.title?.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-|-$/g, '') || 'documento';
}

const EXPORT_FORMAT_LABELS = {md: 'el archivo de texto', docx: 'el archivo Word', pdf: 'el PDF'};

function channelLabel() {
  if (privateSpace()) return window.__bardoChannelContext?.workspaceName || privateSpace().name;
  const name = window.__bardoChannelContext?.channelName;
  return name ? `#${name}` : 'este canal';
}

function isImportBlocked(doc) {
  return doc?.importStatus === 'pending' || doc?.importStatus === 'failed';
}

function newLocalId() {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function readDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey()) || 'null');
    if (!draft) return null;
    const hasContent = Boolean(String(draft.title || '').trim() || String(draft.description || '').trim()
      || stripHtml(draft.body || ''));
    return hasContent ? draft : null;
  } catch {
    return null;
  }
}

function loadStore() {
  const initial = window.__BARDO_INITIAL_STORE__;
  if (initial && Array.isArray(initial.docs)) {
    return {version: STORE_VERSION, docs: initial.docs, deletedIds: [...new Set(initial.deletedIds || [])]};
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(storeKey()) || 'null');
    if (!parsed || parsed.version !== STORE_VERSION || !Array.isArray(parsed.docs)) {
      return {version: STORE_VERSION, docs: [], deletedIds: []};
    }
    return {
      version: STORE_VERSION,
      docs: parsed.docs,
      deletedIds: [...new Set(parsed.deletedIds || [])],
    };
  } catch {
    return {version: STORE_VERSION, docs: [], deletedIds: []};
  }
}

let storageWarningShown = false;

function warnStorageFull() {
  if (storageWarningShown) return;
  storageWarningShown = true;
  toast(window.__BARDO_PRODUCTION__
    ? 'No pudimos guardar una copia en este dispositivo. Mantén Bardo abierto hasta que veas «Guardado» o copia tu contenido.'
    : 'Este dispositivo no tiene espacio para guardar más. Descarga o elimina documentos para no perder cambios.');
}

function saveStore(store) {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(store));
    return true;
  } catch (error) {
    console.warn('Bardo Docs: no se pudo escribir en localStorage', error);
    warnStorageFull();
    return false;
  }
}

/**
 * Copia de seguridad de esta cuenta y canal. Las copias antiguas sin dueño
 * permanecen intactas, pero nunca se aplican a una sesión autenticada distinta.
 */
function readJournal() {
  const keys = [journalKey()];
  for (const key of keys) {
    try {
      const journal = JSON.parse(localStorage.getItem(key) || 'null');
      if (journal?.docId && journal.snapshot) return {...journal, storageKey: key};
    } catch {}
  }
  return null;
}

function writeJournal(entry) {
  try {
    localStorage.setItem(journalKey(), JSON.stringify(entry));
    return true;
  } catch (error) {
    console.warn('Bardo Docs: no se pudo escribir la copia de seguridad', error);
    return false;
  }
}

function clearJournal(docId) {
  try {
    const journal = readJournal();
    if (!journal || journal.docId === docId) localStorage.removeItem(journal?.storageKey || journalKey());
  } catch {}
}

/** Aplica una edición que quedó en la copia de seguridad (p. ej. tras cerrar la Activity). */
function applyJournal(store) {
  const journal = readJournal();
  if (!journal) return {store, journal: null};
  const doc = store.docs.find(item => item.id === journal.docId);
  if (!doc) return {store, journal: null};
  const snap = journal.snapshot;
  const same = (doc.title || '') === (snap.title || '')
    && (doc.description || '') === (snap.description || '')
    && (doc.body || '') === (snap.body || '');
  if (same) {
    clearJournal(journal.docId);
    return {store, journal: null};
  }
  return {
    store: {...store, docs: store.docs.map(item => (item.id === doc.id ? {...item, ...snap} : item))},
    journal,
  };
}

function saveDraft(snapshot) {
  try {
    localStorage.setItem(draftKey(), JSON.stringify(snapshot));
    return true;
  } catch (error) {
    console.warn('Bardo Docs: no se pudo guardar el borrador', error);
    warnStorageFull();
    return false;
  }
}

// `context="reader"`: the reader header already shows "Editar" (primary) and
// "Compartir en el canal" (icon button), so the menu doesn't repeat them.
function DocActionMenu({doc, onAction, triggerLabel = 'Más acciones', context = 'row'}) {
  const inReader = context === 'reader';
  const blocked = isImportBlocked(doc);
  const isProduction = Boolean(window.__BARDO_PRODUCTION__);
  const personal = isPersonalDoc(doc);
  const ownsPersonal = personal && docRole(doc) === 'owner';
  const copyToPersonal = privateSpace() || (personal && !ownsPersonal);
  const canEdit = canEditDoc(doc);
  const canManage = canManageDoc(doc);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={triggerLabel}
            className="icon-button-circle text-muted-foreground hover:text-foreground shrink-0"
          >
            <EllipsisVertical width={16} height={16} />
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-56">
        {!inReader && (
          <DropdownMenuItem onClick={() => onAction('open', doc)}>
            <Eye width={15} height={15} className="text-muted-foreground" />
            <span>Abrir</span>
          </DropdownMenuItem>
        )}
        {!blocked && (
          <>
            {!inReader && canEdit && (
              <DropdownMenuItem onClick={() => onAction('edit', doc)}>
                <Pencil width={15} height={15} className="text-muted-foreground" />
                <span>Editar</span>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => onAction('duplicate', doc)}>
              <Copy width={15} height={15} className="text-muted-foreground" />
              <span>{copyToPersonal ? 'Guardar una copia personal' : 'Duplicar'}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAction('copy', doc)}>
              <FileText width={15} height={15} className="text-muted-foreground" />
              <span>Copiar texto</span>
            </DropdownMenuItem>
            {!inReader && !personal && !privateSpace() && (
              <DropdownMenuItem onClick={() => onAction('publish', doc)}>
                <PaperPlane width={15} height={15} className="text-muted-foreground" />
                <span>Compartir en el canal</span>
              </DropdownMenuItem>
            )}
            {!doc.archived && (!inReader || (!personal && !privateSpace())) && (
              <DropdownMenuItem onClick={() => onAction('share-link', doc)}>
                <Link width={15} height={15} className="text-muted-foreground" />
                <span>{ownsPersonal ? 'Compartir…' : 'Compartir enlace'}</span>
              </DropdownMenuItem>
            )}
            {privateSpace() && !personal && docRole(doc) === 'owner' && (
              <DropdownMenuItem onClick={() => window.location.assign(`/?private=${encodeURIComponent(privateSpace().id)}&doc=${encodeURIComponent(doc.id)}`)}>
                <Persons width={15} height={15} className="text-muted-foreground" />
                <span>Gestionar permisos</span>
              </DropdownMenuItem>
            )}
            {ownsPersonal && !doc.archived && isProduction && !personalWorkspace() && !workspaceReadOnly() && (
              <DropdownMenuItem onClick={() => onAction('move-to-channel', doc)}>
                <FolderArrowRight width={15} height={15} className="text-muted-foreground" />
                <span>{privateSpace() ? 'Llevar a este espacio' : 'Llevar a este canal'}</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator />

            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FileArrowUp width={15} height={15} className="text-muted-foreground" />
                <span>Descargar</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-56">
                {isProduction && (
                  <>
                    <DropdownMenuItem onClick={() => onAction('pdf', doc)}>
                      <FileText width={15} height={15} className="text-muted-foreground" />
                      <span>PDF (.pdf)</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onAction('docx', doc)}>
                      <FileText width={15} height={15} className="text-muted-foreground" />
                      <span>Word (.docx)</span>
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuItem onClick={() => onAction('markdown', doc)}>
                  <FileText width={15} height={15} className="text-muted-foreground" />
                  <span>Texto con formato (.md)</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onAction('text-preview', doc)}>
                  <Eye width={15} height={15} className="text-muted-foreground" />
                  <span>Ver como texto</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </>
        )}

        {canManage && <DropdownMenuSeparator />}

        {!canManage ? null : doc.archived ? (
          <>
            <DropdownMenuItem onClick={() => onAction('restore', doc)}>
              <Archive width={15} height={15} className="text-muted-foreground" />
              <span>Restaurar documento</span>
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => onAction('permanent-delete', doc)}>
              <TrashBin width={15} height={15} className="text-destructive" />
              <span>Eliminar definitivamente</span>
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onClick={() => onAction('archive', doc)}>
            <Archive width={15} height={15} className="text-muted-foreground" />
            <span>Archivar documento</span>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RichBody({html, onChecklistChange, className = ''}) {
  const ref = useRef(null);
  const readOnly = !onChecklistChange;
  const {markup, sections} = useMemo(() => prepareReader(html, {readOnly}), [html, readOnly]);
  useEffect(() => {
    if (ref.current?.querySelector('bardo-voice-note')) {
      void import('./voice/DocumentVoicePlayer.jsx').catch(() => toast('No se pudo cargar el reproductor de voz. Vuelve a abrir el documento.'));
    }
  }, [markup]);
  const body = (
    <div
      ref={ref}
      className={`doc-body ${className}`}
      dangerouslySetInnerHTML={markup}
      onClick={e => {
        // Enlaces: dentro de Discord se abren con openExternalLink.
        const link = e.target.closest?.('a[href]');
        if (link && ref.current?.contains(link)) {
          e.preventDefault();
          void openExternalUrl(link.getAttribute('href')).then(opened => {
            if (!opened) toast('No se pudo abrir el enlace. Inténtalo de nuevo.');
          });
          return;
        }
        const control = e.target.closest?.('.check-control');
        if (!control || !ref.current?.contains(control) || !onChecklistChange) return;
        e.preventDefault();
        const li = control.closest('li');
        const index = checklistItems(ref.current).indexOf(li);
        li.classList.toggle('done');
        const done = li.classList.contains('done');
        control.setAttribute('aria-pressed', done ? 'true' : 'false');
        control.setAttribute('aria-label', done ? 'Marcar como pendiente' : 'Marcar como completado');
        onChecklistChange(cleanEditorHtml(ref.current), {index, done});
      }}
    />
  );
  return sections.length ? (
    <div className="reader-content">
      <ReaderOutline sections={sections} bodyRef={ref} />
      {body}
    </div>
  ) : body;
}

function EmptyState({query, onClearSearch, onNewDoc, onUpload, uploading = false, onShowArchived, archivedCount = 0, isArchived = false, space = 'channel'}) {
  const personal = space === 'personal';
  return (
    <Empty className="my-8">
      <EmptyMedia variant="icon">
        {personal && !query && !isArchived ? (
          <Lock width={20} height={20} className="text-muted-foreground" />
        ) : isArchived ? (
          <Archive width={20} height={20} className="text-muted-foreground" />
        ) : (
          query
            ? <Magnifier width={20} height={20} aria-hidden="true" className="text-muted-foreground" />
            : <FileText width={20} height={20} aria-hidden="true" className="text-muted-foreground" />
        )}
      </EmptyMedia>
      <EmptyHeader>
        <EmptyTitle>
          {query
            ? 'Sin resultados'
            : isArchived
              ? 'No hay documentos archivados'
              : personal
                ? 'Tu espacio personal está vacío'
                : 'Todavía no hay documentos'}
        </EmptyTitle>
        {(query || (!isArchived && (personal || !workspaceReadOnly()))) && (
          <EmptyDescription>
            {query
              ? (!isArchived && archivedCount > 0
                ? `Ningún documento activo coincide con «${query}».`
                : `Ningún documento coincide con «${query}».`)
              : personal
                ? 'Guarda documentos para ti y compártelos por enlace cuando quieras.'
                : 'Crea uno o sube un archivo Word, PDF o de texto.'}
          </EmptyDescription>
        )}
      </EmptyHeader>
      <EmptyContent>
        {query ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClearSearch}>
              Limpiar búsqueda
            </Button>
            {!isArchived && archivedCount > 0 && (
              <Button variant="ghost" size="sm" onClick={onShowArchived}>
                Buscar en Archivados
              </Button>
            )}
          </div>
        ) : !isArchived && (personal || !workspaceReadOnly()) ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button variant="secondary" size="sm" data-route-href="#new" onClick={onNewDoc}>
              <Plus width={16} height={16} /> Nuevo documento
            </Button>
            <Button variant="secondary" size="sm" disabled={uploading} onClick={onUpload}>
              <File width={16} height={16} /> Subir archivo
            </Button>
          </div>
        ) : null}
      </EmptyContent>
    </Empty>
  );
}

// Acciones del header: píldora de 32 px; bajo 480 px queda solo el ícono.
const HEADER_BUTTON_CLASS = 'header-compact-button h-8 px-3 font-medium flex items-center gap-1.5';

/**
 * Header de las vistas de Bardo. Con `nav`, tres columnas: lo propio de la
 * vista a la izquierda, las pestañas del Hub centradas (no se mueven al
 * cambiar de vista) y las acciones con el perfil a la derecha.
 */
function DocsHeader({children, nav = null, actions, className = '', onOpenSettings}) {
  return (
    <header className={cn('doc-topbar app-host-header', nav && 'has-hub-tabs', className)}>
      <div className="topbar-left">{children}</div>
      {nav}
      <div className="topbar-right">
        {actions}
        {/* Perfil: Ajustes por alcance y tema, en un solo lugar. */}
        <UserMenu onOpenSettings={onOpenSettings} />
      </div>
    </header>
  );
}

function ThemeModeMenu() {
  const {theme, setTheme} = useTheme();
  const {iconRef, handlers} = useIconAnimation();
  const isDark = theme === 'dark'
    || (theme === 'system' && typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));

  const toggleTheme = () => {
    const nextTheme = isDark ? 'light' : 'dark';
    setTheme(nextTheme);
  };

  return (
    <Button
      size="icon-sm"
      variant="ghost"
      onClick={toggleTheme}
      className="theme-mode-trigger icon-button-circle h-8 w-8 text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
      aria-label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      title={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
      {...handlers}
    >
      {isDark ? <SunIcon ref={iconRef} size={16} aria-hidden="true" /> : <MoonIcon ref={iconRef} size={16} aria-hidden="true" />}
    </Button>
  );
}

const UPLOAD_ACCEPT = '.md,.markdown,.txt,.pdf,.docx,text/markdown,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function PersistentHeader({route, doc, onBack, onEdit, onAction, onNavigateModule, onOpenSettings, docReturn = null}) {
  const isLibrary = route.type === 'library';
  const isPlanner = route.type === 'planner';
  const isKanban = route.type === 'kanban';
  const isHome = route.type === 'home';
  const isPlannerSubview = isPlanner && route.tab && route.tab !== 'home';

  return (
    <DocsHeader
      onOpenSettings={onOpenSettings}
      className={isHome || isLibrary || isPlanner || isKanban || route.type === 'voice' ? 'library-header' : ''}
      nav={<ModuleTabs active={moduleForRoute(route)} onNavigate={onNavigateModule} />}
      actions={doc && !isLibrary && !isPlanner && !isKanban ? (
        <div key="document-actions" className="header-slot-enter flex items-center gap-1">
          {!isImportBlocked(doc) && (
            <>
              {isPersonalDoc(doc) || privateSpace() ? (
                !doc.archived && (
                  <IconButton label={isPersonalDoc(doc) && docRole(doc) === 'owner' ? 'Compartir' : 'Compartir enlace'} onClick={() => onAction('share-link', doc)}>
                    <Link width={16} height={16} />
                  </IconButton>
                )
              ) : (
                <IconButton label="Compartir en el canal" onClick={() => onAction('publish', doc)}>
                  <PaperPlane width={16} height={16} />
                </IconButton>
              )}
              {canEditDoc(doc) && (
                <Button variant="default" size="sm" data-route-href={`#edit-${doc.id}`} onClick={onEdit} aria-label="Editar" title="Editar" className={cn(HEADER_BUTTON_CLASS, 'ml-1')}>
                  <Pencil width={14} height={14} aria-hidden="true" /> <span className="header-label">Editar</span>
                </Button>
              )}
            </>
          )}
          <DocActionMenu doc={doc} context="reader" triggerLabel="Más acciones del documento" onAction={onAction} />
        </div>
      ) : null}
    >
      {/* La marca es siempre el mismo elemento (no se vuelve a montar ni a
          animar al cambiar de vista); en una subvista la reemplaza «volver». */}
      {isPlannerSubview ? (
        <Button
          key="planner-back"
          variant="ghost"
          size="sm"
          onClick={onBack}
          aria-label="Volver a Reuniones"
          className="back-button h-8 px-2.5 text-muted-foreground hover:text-foreground font-medium flex items-center gap-1"
        >
          <ChevronLeft width={15} height={15} aria-hidden="true" /> <span className="header-label">Reuniones</span>
        </Button>
      ) : doc && !isHome && !isLibrary && !isPlanner && !isKanban ? (
        <Button key="document-title" variant="ghost" size="sm" onClick={onBack} aria-label={docReturn ? `Volver a ${docReturn.label}` : `Volver a ${isPersonalDoc(doc) ? 'Personal' : 'Documentos'}`} className="back-button h-8 px-2.5 text-muted-foreground hover:text-foreground font-medium flex items-center gap-1">
          <ChevronLeft width={15} height={15} aria-hidden="true" /> <span className="header-label">{docReturn ? docReturn.label : isPersonalDoc(doc) ? 'Personal' : 'Documentos'}</span>
        </Button>
      ) : (
        <WorkspaceName key="brand" moduleLabel={HUB_MODULES.find(module => module.id === moduleForRoute(route))?.label} onOpenSettings={onOpenSettings} />
      )}
    </DocsHeader>
  );
}

function DocsResumeCard({Icon, label, title, detail, onOpen, featured}) {
  return (
    <section className="docs-panel continue-section" data-featured={featured ? '' : undefined}>
      <h2 className="section-title docs-panel-heading"><Icon size={18} aria-hidden="true" />{label}</h2>
      <button className="continue-row" type="button" onClick={onOpen}>
        <span className="continue-copy">
          <strong>{title || 'Sin título'}</strong>
          {detail && <span>{detail}</span>}
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </section>
  );
}

function DocsResumeGrid({children}) {
  const isPresent = useIsPresent();
  return <div className="docs-resume-grid" inert={!isPresent}>{children}</div>;
}

function documentListContext(doc) {
  if (doc.archived) return 'Archivado';
  if (doc.importStatus === 'failed') return 'No pudimos leer este archivo';
  if (doc.importStatus === 'pending') return 'Procesando archivo…';
  return docSpaceNote(doc) || (doc.origin === 'Creado en Bardo' ? '' : doc.origin);
}

const DocumentRow = memo(function DocumentRow({doc, onOpen, onDocAction}) {
  return (
    <ListItem className="doc-row" contentClassName="doc-row-main" onClick={() => onOpen(doc.id)}
      icon={doc.archived ? <Archive size={18} /> : doc.importStatus === 'failed' ? <TriangleExclamation size={18} /> : isSharedWithMe(doc) ? <Persons size={18} /> : <File size={18} />}
      title={doc.title || 'Sin título'}
      detail={[documentAuthorName(doc), documentListContext(doc)].filter(Boolean).join(' · ')}
      end={<ListItemDate date={doc.updatedAt || doc.createdAt} />}
      actions={<DocActionMenu
        doc={doc}
        triggerLabel={`Más acciones de ${doc.title || 'este documento'}`}
        onAction={(action) => onDocAction(action, doc.id)}
      />} />
  );
});

function Library({
  docs,
  query,
  setQuery,
  continueDoc,
  onContinue,
  draft = null,
  onContinueDraft,
  onOpen,
  onNew,
  onUpload,
  uploading = false,
  onDocAction,
  activeTab = 'active',
  onTabChange,
  activeCount = 0,
  archivedCount = 0,
  parkedChanges = [],
  onRetryParked,
  onDiscardParked,
  space = 'channel',
  onSpaceChange,
  spaceCounts = {},
  historyPage = null,
}) {
  const fileInputRef = useRef(null);
  const searchRef = useRef(null);
  const listRef = useRef(null);
  const focusAfterPage = useRef(null);
  const fetchNext = event => {
    focusAfterPage.current = {ids: new Set(docs.map(d => d.id)), button: event.currentTarget, space, activeTab, query};
    historyPage.loadMore();
  };
  useEffect(() => {
    const mark = focusAfterPage.current;
    if (!mark || historyPage?.state === 'loading') return;
    focusAfterPage.current = null;
    if (historyPage?.state !== 'ready' || mark.space !== space || mark.activeTab !== activeTab || mark.query !== query) return;
    if (document.activeElement !== mark.button && document.activeElement !== document.body) return;
    const index = docs.findIndex(doc => !mark.ids.has(doc.id));
    if (index >= 0) listRef.current?.querySelectorAll('.doc-row-main')[index]?.focus();
  }, [historyPage?.state, space, activeTab, query, docs]);
  const isArchivedTab = activeTab === 'archived';
  const waitingForFirstPage = historyPage?.state === 'loading' && docs.length === 0;
  const isPersonalSpace = space === 'personal';
  const showDraft = draft && !query && !isArchivedTab && docSpace(draft) === space;
  const showReading = continueDoc && !query && !isArchivedTab && docSpace(continueDoc) === space;
  const parkedNames = `${parkedChanges.slice(0, 3).map(item => `«${item.title}»`).join(', ')}${parkedChanges.length > 3 ? '…' : ''}`;

  return (
    <section className="library docs-library route-active" aria-labelledby="docs-title">
      <div className="library-inner">
        <header className="docs-page-header">
          <h1 id="docs-title">Documentos</h1>
          {(isPersonalSpace || !workspaceReadOnly()) && <div className="docs-page-actions">
            <Button variant="secondary" size="lg" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
              <Upload data-icon="inline-start" aria-hidden="true" /> {uploading ? 'Subiendo archivo…' : 'Subir archivo'}
            </Button>
            <Button size="lg" data-route-href="#new" onClick={onNew} aria-label="Nuevo documento">
              <Plus data-icon="inline-start" aria-hidden="true" /> <span>Nuevo<span className="hidden sm:inline"> documento</span></span>
            </Button>
          </div>}
        </header>
        <input
          ref={fileInputRef}
          className="library-file-input"
          type="file"
          accept={UPLOAD_ACCEPT}
          tabIndex={-1}
          aria-hidden="true"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onUpload(file);
          }}
        />
        {/* Dos espacios: los del canal y los tuyos. Es navegación (cada uno tiene
            su dirección), así que son enlaces con aria-current. */}
        <div className="docs-library-tools">
          {!personalWorkspace() && <nav className="docs-spaces" aria-label="Espacio de documentos">
            <SegmentIndicator />
            {Object.values(SPACES).map(item => (
              <a
                key={item.id}
                href={item.hash}
                aria-current={space === item.id ? 'page' : undefined}
                className="docs-space-tab"
                onClick={event => {
                  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  onSpaceChange?.(item.id);
                }}
              >
                {item.id === 'personal' ? <Lock width={14} height={14} aria-hidden="true" /> : <Persons width={14} height={14} aria-hidden="true" />}
                <span>{privateSpace() && item.id === 'channel' ? 'Este espacio' : item.label}</span>
                {Number.isFinite(spaceCounts[item.id]) && <span className="docs-space-count">{spaceCounts[item.id]}</span>}
              </a>
            ))}
          </nav>}
          <SearchField
            className="docs-search"
            label="Buscar documentos"
            placeholder={isArchivedTab ? 'Buscar en archivados…' : isPersonalSpace ? 'Buscar en Personal…' : 'Buscar documentos…'}
            value={query}
            maxLength={200}
            onValueChange={setQuery}
            inputRef={searchRef}
          />
        </div>
        {isPersonalSpace && !isArchivedTab && activeCount > 0 && (
          <p className="docs-space-hint">Los documentos personales solo se comparten si habilitas su enlace.</p>
        )}

        {parkedChanges.length > 0 && !isArchivedTab && !isPersonalSpace && (
          <section className="library-section continue-section">
            <div className="doc-inline-notice" role="status">
              <span>
                <strong>Cambios sin enviar de otro canal</strong>
                <br />
                {parkedChanges.length === 1
                  ? `1 cambio en ${parkedNames} se enviará cuando abras Bardo en su canal.`
                  : `${parkedChanges.length} cambios en ${parkedNames} se enviarán cuando abras Bardo en su canal.`}
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" size="sm" onClick={onRetryParked}>Reintentar</Button>
                <Button variant="ghost" size="sm" onClick={onDiscardParked}>Descartar</Button>
              </div>
            </div>
          </section>
        )}

        <Collapsible.Root open={Boolean(showDraft || showReading)}>
          <Collapsible.Panel>
            <DocsResumeGrid>
              {showDraft && <DocsResumeCard Icon={DraftIcon} label="Borrador sin terminar" title={draft.title}
                detail="Solo tú lo ves, en este dispositivo" onOpen={onContinueDraft} featured />}
              {showReading && <DocsResumeCard Icon={ReadingIcon} label="Continuar lectura" title={continueDoc.title}
                detail={[documentAuthorName(continueDoc), documentListContext(continueDoc), formatChangeTime(continueDoc)].filter(Boolean).join(' · ')}
                onOpen={onContinue} featured={!showDraft} />}
            </DocsResumeGrid>
          </Collapsible.Panel>

          <section className="docs-panel" aria-label="Biblioteca de documentos">
            <div className="docs-list-heading">
              <div className="docs-filter" role="group" aria-label="Mostrar documentos">
                <SegmentIndicator />
                <button
                  type="button"
                  aria-pressed={activeTab === 'active'}
                  onClick={() => onTabChange?.('active')}
                >
                  Activos{activeCount != null && ` (${activeCount})`}
                </button>
                <button
                  type="button"
                  aria-pressed={activeTab === 'archived'}
                  onClick={() => onTabChange?.('archived')}
                >
                  Archivados{archivedCount != null && ` (${archivedCount})`}
                </button>
              </div>
              {query && (!historyPage || historyPage.state === 'ready') && (
                <span className="text-xs text-muted-foreground" role="status">
                  {docs.length}{historyPage?.nextCursor ? '+' : ''} {docs.length === 1 ? 'resultado' : 'resultados'}
                </span>
              )}
            </div>
            {waitingForFirstPage ? (
              <LoadingSkeleton variant="library-rows" label="Cargando documentos…" />
            ) : docs.length > 0 ? (
              <ul className="docs-list" role="list" ref={listRef} key={`${space}:${activeTab}`}>
                {docs.map(doc => (
                  <DocumentRow key={doc.id} doc={doc} onOpen={onOpen} onDocAction={onDocAction} />
                ))}
              </ul>
            ) : (!historyPage || historyPage.state === 'ready') && (
              <EmptyState
                query={query}
                isArchived={isArchivedTab}
                archivedCount={archivedCount}
                onClearSearch={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                onShowArchived={() => onTabChange?.('archived')}
                onNewDoc={onNew}
                onUpload={() => fileInputRef.current?.click()}
                uploading={uploading}
                space={space}
              />
            )}
            {historyPage && !waitingForFirstPage && (
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <span role="status" className={historyPage.error ? 'text-sm text-muted-foreground' : 'sr-only'}>
                  {historyPage.state === 'loading' ? 'Cargando documentos…' : historyPage.error}
                </span>
                {(historyPage.nextCursor || historyPage.error) && (
                  <Button variant="secondary" size="sm" disabled={historyPage.state === 'loading'} onClick={fetchNext}>
                    {historyPage.error ? 'Reintentar' : 'Cargar más documentos'}
                  </Button>
                )}
              </div>
            )}
          </section>
        </Collapsible.Root>
      </div>
    </section>
  );
}

function ImportFailedState({doc, onRemove, onDownloadOriginal}) {
  return (
    <div className="import-failed-state" role="alert">
      <div className="flex items-start gap-3">
        <TriangleExclamation width={20} height={20} className="text-destructive shrink-0 mt-0.5" aria-hidden="true" />
        <div className="min-w-0">
          <p className="font-semibold text-foreground">No pudimos leer este archivo</p>
          <p className="text-sm text-muted-foreground mt-1">
            {doc.importError || 'El archivo puede estar dañado, protegido con contraseña o ser un escaneo sin texto.'}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 mt-4">
        {doc.hasSource !== false && (
          <Button variant="secondary" size="sm" onClick={onDownloadOriginal}>
            <ArrowDownToLine width={15} height={15} /> Descargar original
          </Button>
        )}
        {canManageDoc(doc) && <Button variant="destructive" size="sm" onClick={onRemove}>
          <TrashBin width={15} height={15} /> Eliminar
        </Button>}
      </div>
    </div>
  );
}

function Reader({
  doc,
  onChecklistChange,
  onSaveCopy,
  skipTransition = false,
  showSharePrompt = false,
  onShare,
  onDismissShare,
  onRestore,
  onRemoveFailedImport,
  onDownloadOriginal,
}) {
  const failed = doc.importStatus === 'failed';
  const pending = doc.importStatus === 'pending';
  return (
    <section className={`doc-route route-active ${skipTransition ? 'route-no-transition' : ''}`.trim()}>
      <article className="document-shell">
        <header className="doc-intro">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs text-muted-foreground">
              {changeActorName(doc) ? `Editado por ${changeActorName(doc)} · ` : 'Editado '}{formatChangeTime(doc)}
            </span>
          </div>
          <h1 className="doc-title">{doc.title || 'Sin título'}</h1>
          {doc.description && <p className="doc-description">{doc.description}</p>}
          {doc.archived && (
            <div className="doc-inline-notice" role="status">
              <span>Este documento está archivado.</span>
              {canManageDoc(doc) && <Button variant="secondary" size="sm" onClick={onRestore}>Restaurar</Button>}
            </div>
          )}
          {!isPersonalDoc(doc) && !canEditDoc(doc) && !doc.archived && (
            <p className="text-sm text-muted-foreground">Solo lectura</p>
          )}
          {isSharedWithMe(doc) && !doc.archived && (
            <div className="doc-inline-notice" role="note">
              <span>
                {docRole(doc) === 'viewer'
                  ? `${doc.createdByName || 'Otra persona'} te lo compartió para leer. Para cambiarlo, guarda una copia personal.`
                  : `${doc.createdByName || 'Otra persona'} te lo compartió. Puedes editarlo; los cambios los ve quien tenga el enlace.`}
              </span>
              {docRole(doc) === 'viewer' && <Button variant="secondary" size="sm" onClick={onSaveCopy}>Guardar una copia</Button>}
            </div>
          )}
          {showSharePrompt && !doc.archived && (
            <div className="doc-inline-notice" role="status">
              <span>Documento creado. ¿Quieres compartirlo en {channelLabel()}?</span>
              <div className="flex gap-2">
                <Button variant="default" size="sm" onClick={onShare}>Compartir en el canal</Button>
                <Button variant="ghost" size="sm" onClick={onDismissShare}>Ahora no</Button>
              </div>
            </div>
          )}
          {pending && (
            <p className="import-pending-banner text-sm text-muted-foreground" role="status">
              Procesando archivo…
            </p>
          )}
        </header>
        {failed ? (
          <ImportFailedState doc={doc} onRemove={onRemoveFailedImport} onDownloadOriginal={onDownloadOriginal} />
        ) : (
          <RichBody className="reader-body" html={pending ? '' : doc.body} onChecklistChange={pending || !canEditDoc(doc) ? undefined : onChecklistChange} />
        )}
      </article>
    </section>
  );
}

function DeleteAlertDialog({isOpen, doc, action = 'archive', onConfirm, onCancel}) {
  const isArchive = action === 'archive';
  return (
    <AlertDialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isArchive ? '¿Archivar este documento?' : '¿Eliminar este documento?'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isArchive
              ? `«${doc?.title || 'Sin título'}» dejará de aparecer en Activos${isPersonalDoc(doc) ? '' : privateSpace() ? ' para todo el espacio' : ' para todo el canal'}. Podrás restaurarlo desde Archivados.`
              : `«${doc?.title || 'Sin título'}» se eliminará${isPersonalDoc(doc) ? '' : privateSpace() ? ' para todo el espacio' : ' para todo el canal'}. Esta acción no se puede deshacer.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>
            Cancelar
          </AlertDialogCancel>
          <AlertDialogAction
            variant={isArchive ? 'default' : 'destructive'}
            onClick={() => onConfirm(doc?.id, action)}
          >
            {isArchive ? 'Sí, archivar' : 'Sí, eliminar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ShareConfirmDialog({isOpen, doc, onConfirm, onCancel}) {
  return (
    <AlertDialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>¿Compartir en {channelLabel()}?</AlertDialogTitle>
          <AlertDialogDescription>
            Todos en el canal verán una tarjeta de «{doc?.title || 'Sin título'}».
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancelar</AlertDialogCancel>
          <AlertDialogAction onClick={() => onConfirm(doc?.id)}>Compartir</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function MinutesEditedDialog({isOpen, title, isAgenda = false, onCopy, onReplace, onCancel}) {
  return (
    <AlertDialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{isAgenda ? '¿Reemplazar la agenda editada?' : '¿Reemplazar el acta editada?'}</AlertDialogTitle>
          <AlertDialogDescription>
            Si la reemplazas, se perderán los cambios hechos a «{title || (isAgenda ? 'Agenda de reunión' : 'Acta de reunión')}» en Documentos.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancelar</AlertDialogCancel>
          <Button variant="outline" onClick={onReplace}>Reemplazar</Button>
          <AlertDialogAction autoFocus onClick={onCopy}>Guardar copia</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DiscardParkedDialog({isOpen, count, onConfirm, onCancel}) {
  return (
    <AlertDialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>¿Descartar los cambios sin enviar?</AlertDialogTitle>
          <AlertDialogDescription>
            {count === 1
              ? 'Se eliminará de este dispositivo 1 cambio que no se pudo enviar. Esta acción no se puede deshacer.'
              : `Se eliminarán de este dispositivo ${count} cambios que no se pudieron enviar. Esta acción no se puede deshacer.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onCancel}>Cancelar</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>Sí, descartar</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function NewDocChoiceDialog({isOpen, draft, onContinue, onStartNew, onCancel}) {
  const continueButton = useRef(null);
  return (
    <AlertDialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <AlertDialogContent initialFocus={continueButton}>
        <AlertDialogHeader>
          <AlertDialogTitle>Tienes un borrador sin terminar</AlertDialogTitle>
          <AlertDialogDescription>
            Si empiezas uno nuevo, se descartará «{draft?.title || 'Sin título'}».
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction variant="destructive" onClick={onStartNew}>Descartar y empezar otro</AlertDialogAction>
          <AlertDialogAction ref={continueButton} onClick={onContinue}>Continuar borrador</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Enlace sin acceso: se nombra qué era, nunca dónde está.
const DENIED_LAUNCH_NOUNS = {doc: 'este documento', meeting: 'esta reunión', task: 'esta tarea'};

function LaunchNoticeDialog({notice, onRestore, onClose}) {
  const archived = notice?.kind === 'archived';
  const denied = notice?.kind === 'denied';
  const title = denied
    ? `No tienes acceso a ${DENIED_LAUNCH_NOUNS[notice.target] || 'este enlace'}`
    : archived ? 'Este documento fue archivado' : 'Este documento ya no existe';
  return (
    <AlertDialog open={Boolean(notice)} onOpenChange={open => !open && onClose()}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {denied
              ? privateSpace() ? 'Pídele a quien compartió el enlace que revise tus permisos.' : 'Bardo solo te muestra lo que puedes ver en Discord. Pídele a quien te envió el enlace que te dé acceso.'
              : archived
                ? `«${notice?.title || 'Sin título'}» está en Archivados.`
                : 'Puede que lo hayan eliminado o que no esté disponible en este espacio.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {archived && canManageDoc(notice.doc) ? (
            <>
              <AlertDialogCancel onClick={onClose}>Cerrar</AlertDialogCancel>
              <AlertDialogAction onClick={onRestore}>Restaurar</AlertDialogAction>
            </>
          ) : (
            <AlertDialogAction onClick={onClose}>Entendido</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function InsertLinkModal({isOpen, isEditing = false, linkValue, setLinkValue, onApply, onRemove, onOpenLink, onCancel}) {
  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Editar enlace' : 'Agregar enlace'}</DialogTitle>
        </DialogHeader>
        <Field className="w-full">
          <FieldLabel htmlFor="bardo-link-url" className="sr-only">Dirección del enlace</FieldLabel>
          <Input
            id="bardo-link-url"
            autoFocus
            inputMode="url"
            placeholder="https://ejemplo.com"
            value={linkValue}
            onChange={e => setLinkValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && linkValue.trim()) {
                e.preventDefault();
                onApply();
              }
            }}
          />
        </Field>
        <DialogFooter className="flex-wrap gap-2">
          {isEditing && (
            <>
              <Button variant="ghost" size="sm" onClick={onOpenLink} disabled={!linkValue.trim()}>
                <ArrowUpRightFromSquare width={14} height={14} /> Abrir
              </Button>
              <Button variant="ghost" size="sm" onClick={onRemove}>
                <LinkSlash width={14} height={14} /> Quitar enlace
              </Button>
            </>
          )}
          <Button variant="ghost" size="sm" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="default" size="sm" disabled={!linkValue.trim()} onClick={onApply}>
            {isEditing ? 'Guardar' : 'Agregar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TextPreviewModal({isOpen, doc, onCopy, onCancel}) {
  const text = doc ? documentPlainText(doc) : '';

  return (
    <Dialog open={isOpen} onOpenChange={open => !open && onCancel()}>
      <DialogContent scrollable={false} className="sm:max-w-2xl max-h-[85dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>Texto del documento</DialogTitle>
          <DialogDescription className="truncate">{doc?.title || 'Sin título'}</DialogDescription>
        </DialogHeader>
        <OverlayScrollArea className="-mx-6 min-h-0 max-h-[calc(85dvh-12rem)]" contentClassName="px-6 py-2">
          <pre className="markdown-preview-content" tabIndex="0" aria-label="Texto del documento">{text}</pre>
        </OverlayScrollArea>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            <ChevronLeft width={15} height={15} /> Volver
          </Button>
          <Button variant="default" size="sm" onClick={() => onCopy(text)}>
            <Copy width={15} height={15} /> Copiar texto
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function App() {
  const storeRef = useRef(null);
  const recoveredJournalRef = useRef(null);
  const lastPersistOkRef = useRef(true);
  if (storeRef.current === null) {
    const recovered = applyJournal(loadStore());
    storeRef.current = recovered.store;
    recoveredJournalRef.current = recovered.journal;
  }
  const [store, setStoreState] = useState(() => storeRef.current);
  const [route, setRoute] = useState(parseRoute);
  useEffect(listenForRouteIntent, []);
  // Abrir un documento desde una tarea: "Volver" regresa a esa tarea.
  const [docReturn, setDocReturn] = useState(null);
  const [kanbanQuickAdd, setKanbanQuickAdd] = useState(0);
  const [settings, setSettings] = useState(null);
  const recorder = usePersonalRecorder(window.__BARDO_USER__?.id || (import.meta.env.DEV && !window.__BARDO_PRODUCTION__ && 'local'), route.type === 'voice');
  useEffect(() => {
    const name = HUB_MODULES.find(module => module.id === moduleForRoute(route))?.label;
    document.title = settings?.open ? 'Ajustes · Bardo' : `${name} · Bardo`;
  }, [route, settings?.open]);
  // Recuerda el último módulo (para «Al abrir Bardo: lo último que usaste»).
  useEffect(() => {
    const hash = {library: '#docs', doc: '#docs', planner: '#planner', kanban: '#kanban', voice: '#voice'}[route.type];
    if (hash) rememberLastModule(hash);
  }, [route.type]);
  useEffect(() => {
    if (route.type !== 'doc' && route.type !== 'edit') setDocReturn(null);
  }, [route.type]);
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState(null);
  const [linkValue, setLinkValue] = useState('');
  const [lastOpened, setLastOpened] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(lastOpenedKey()) || 'null');
    } catch {
      return null;
    }
  });
  const [draft, setDraft] = useState(readDraft);
  // Cambia para remontar el editor de documento nuevo con una hoja en blanco.
  const [newDocNonce, setNewDocNonce] = useState(0);
  // Documento recién creado: el lector ofrece compartirlo en el canal.
  const [sharePromptDocId, setSharePromptDocId] = useState(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [detailRetry, setDetailRetry] = useState(0);
  const [detailStatus, setDetailStatus] = useState(null);
  // Espacio del documento nuevo en curso: se guarda con el borrador.
  const [newDocSpace, setNewDocSpace] = useState(() => personalWorkspace() ? 'personal' : docSpace(readDraft()));
  const newDocSpaceRef = useRef(newDocSpace);
  newDocSpaceRef.current = newDocSpace;
  // Tarjeta de un documento archivado o eliminado (ver production-bridge).
  const [launchNotice, setLaunchNotice] = useState(null);
  const [uploading, setUploading] = useState(false);
  // Cambios sin enviar que pertenecen a otro canal (cola antigua estacionada).
  const [parkedChanges, setParkedChanges] = useState(() => window.__bardoParkedChanges?.() || []);
  // Revisión por documento: cambia cuando se adopta una versión remota y obliga a
  // remontar el editor con el contenido nuevo.
  const [revisions, setRevisions] = useState({});
  const revisionsRef = useRef({});
  const conflictCopiesRef = useRef(new Map());
  // Documentos recreados con un id nuevo (403): los guardados tardíos se redirigen.
  const redirectsRef = useRef(new Map());
  const lastOpenedRef = useRef(lastOpened);
  const scrollMemory = useRef(new Map());
  const routeRef = useRef(route);
  const pendingRestore = useRef(null);
  const skipNextRouteAnimation = useRef(false);
  const isProduction = Boolean(window.__BARDO_PRODUCTION__);

  const [libraryTab, setLibraryTab] = useState('active');

  /**
   * Única vía para modificar el store: escribe localStorage (si hay espacio) y
   * encola la sincronización de forma síncrona, para que nada dependa de que
   * React alcance a re-renderizar (p. ej. al cerrar la Activity).
   */
  const commitStore = useCallback(updater => {
    const prev = storeRef.current;
    const next = typeof updater === 'function' ? updater(prev) : updater;
    if (!next || next === prev) return prev;
    storeRef.current = next;
    lastPersistOkRef.current = saveStore(next);
    try {
      window.__bardoSyncDocs?.(next);
    } catch (error) {
      console.error('Bardo Docs: no se pudo encolar la sincronización', error);
    }
    setStoreState(next);
    return next;
  }, []);

  // Reenviar una edición recuperada de la copia de seguridad local.
  useEffect(() => {
    const journal = recoveredJournalRef.current;
    if (!journal) return;
    recoveredJournalRef.current = null;
    const doc = storeRef.current.docs.find(item => item.id === journal.docId);
    if (doc && window.__bardoDocsSync?.enqueue) {
      window.__bardoDocsSync.enqueue(doc, {baseUpdatedAt: journal.baseUpdatedAt ?? undefined});
    }
    const persisted = saveStore(storeRef.current);
    try {
      window.__bardoSyncDocs?.(storeRef.current);
    } catch {}
    if (persisted) clearJournal(journal.docId);
  }, []);

  const visibility = documentVisibility();
  const restrictions = useSyncExternalStore(visibility.subscribe, visibility.getSnapshot);
  const docs = useMemo(() => store.docs.filter(doc => visibility.accepts(doc)), [store.docs, visibility, restrictions]);
  const visibleDraft = draft && (isPersonalDoc(draft) || !workspaceReadOnly()) && !restrictions.spaces.has(docSpace(draft)) ? draft : null;
  const librarySpace = personalWorkspace() ? 'personal' : route.type === 'library' ? route.space || 'channel' : 'channel';
  const activeDocs = useMemo(() => docs.filter(doc => !doc.archived), [docs]);
  // Reuniones y tareas son del canal: solo enlazan documentos del canal.
  const channelActiveDocs = useMemo(() => docsInSpace(activeDocs, 'channel'), [activeDocs]);
  const spaceActiveDocs = useMemo(() => docsInSpace(activeDocs, librarySpace), [activeDocs, librarySpace]);
  const archivedDocs = useMemo(() => docsInSpace(docs.filter(doc => Boolean(doc.archived)), librarySpace), [docs, librarySpace]);
  const historyPage = useDocumentHistory({
    enabled: route.type === 'library' && Boolean(window.__bardoFetchDocumentPage),
    space: librarySpace, archived: libraryTab === 'archived', query, revision: historyRevision,
  });
  const localCounts = {channel: channelActiveDocs.length, personal: activeDocs.length - channelActiveDocs.length};
  const spaceCounts = historyPage ? {[librarySpace]: historyPage.counts?.active} : localCounts;
  const activeCount = historyPage ? historyPage.counts?.active ?? null : spaceActiveDocs.length;
  const archivedCount = historyPage ? historyPage.counts?.archived ?? null : archivedDocs.length;

  const displayedDocs = libraryTab === 'archived' ? archivedDocs : spaceActiveDocs;
  const sortedDocs = useMemo(() => [...displayedDocs].sort((a, b) => new Date(b.archivedAt || b.updatedAt) - new Date(a.archivedAt || a.updatedAt)), [displayedDocs]);
  const docsById = useMemo(() => new Map(docs.map(doc => [doc.id, doc])), [docs]);
  const detailId = route.type === 'doc' || route.type === 'edit' ? route.id : null;
  const localEntry = detailId && window.__bardoDocsSync?.pending?.get(detailId);
  const neverCreated = Boolean(localEntry?.doc?.id.startsWith('local-') && !localEntry.baseUpdatedAt && !localEntry.doc.serverUpdatedAt);
  const verifyDetail = Boolean(detailId && window.__bardoFetchDocument && !neverCreated);
  const detailReady = !verifyDetail || (detailStatus?.id === detailId && detailStatus.state === 'ready');
  const currentDoc = detailReady && detailId ? docsById.get(detailId) : null;

  const showToast = useCallback(message => {
    toast(message);
  }, []);

  const bumpRevision = useCallback(ids => {
    const next = {...revisionsRef.current};
    ids.forEach(id => { next[id] = (next[id] || 0) + 1; });
    revisionsRef.current = next;
    setRevisions(next);
  }, []);

  // Los enlaces de tareas y los marcadores del navegador también pueden
  // apuntar a documentos que nunca estuvieron en la primera página.
  const missingDetailId = detailId && !currentDoc ? detailId : null;
  const waitingForDocument = missingDetailId && verifyDetail && (detailStatus?.id !== detailId || detailStatus.state === 'loading');
  useEffect(() => {
    if (!verifyDetail) {
      setDetailStatus(null);
      return undefined;
    }
    let active = true;
    const version = visibility.version();
    setDetailStatus({id: detailId, state: 'loading'});
    window.__bardoFetchDocument(detailId).then(item => {
      if (!active) return;
      if (!item) {
        visibility.denyId(detailId);
        setDetailStatus({id: detailId, state: 'missing'});
        return;
      }
      if (!visibility.grant(docSpace(item), [item.id], version)) throw new Error('Reintenta la comprobación de acceso.');
      commitStore(prev => ({...prev, docs: [...prev.docs.filter(d => d.id !== item.id), item]}));
      setDetailStatus({id: detailId, state: 'ready'});
    }).catch(error => {
      if (!active) return;
      const cached = storeRef.current.docs.find(d => d.id === detailId);
      const offline = !privateSpace() && (error.status === 0 || error.status >= 500) && cached && visibility.accepts(cached);
      setDetailStatus({id: detailId, state: offline ? 'ready' : 'error'});
    });
    return () => { active = false; };
  }, [commitStore, verifyDetail, detailId, detailRetry, visibility]);
  // El permiso de una nota puede cambiar aunque el del espacio siga igual.
  // Revalidar sin sustituir el texto que esté editando la persona.
  const openRole = currentDoc && docRole(currentDoc);
  useEffect(() => {
    if (!privateSpace() || !verifyDetail || !openRole) return;
    const controller = new AbortController();
    async function checkDocument() {
      try {
        const response = await fetch(`/api/docs/${encodeURIComponent(detailId)}`, {
          method: 'HEAD', cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        });
        if (controller.signal.aborted) return;
        if ([403, 404].includes(response.status)) {
          window.__bardoBeforeNavigate?.();
          visibility.denyId(detailId);
          return;
        }
        const role = response.headers.get('X-Bardo-Doc-Role');
        if (!response.ok || !['owner', 'editor', 'viewer'].includes(role) || role === openRole) return;
        if (window.__bardoBeforeNavigate?.() === false) return;
        commitStore(prev => ({...prev, docs: prev.docs.map(doc => doc.id === detailId ? {...doc, role} : doc)}));
        showToast(role === 'viewer' ? 'Ahora solo puedes leer este documento.' : 'Tus permisos del documento cambiaron.');
      } catch {
        // Un corte de red no implica perder el acceso.
      }
    }
    window.addEventListener('bardo-private-access-check', checkDocument);
    return () => {
      controller.abort();
      window.removeEventListener('bardo-private-access-check', checkDocument);
    };
  }, [verifyDetail, detailId, openRole, visibility, commitStore, showToast]);

  // Se abrió la tarjeta de un documento que ya no está entre los activos.
  useEffect(() => {
    const missingId = window.__BARDO_LAUNCH_MISSING_DOC__;
    if (!missingId) return undefined;
    window.__BARDO_LAUNCH_MISSING_DOC__ = null;
    let cancelled = false;
    Promise.resolve(window.__bardoFetchDocument?.(missingId) ?? null).then(serverDoc => {
      if (cancelled) return;
      if (serverDoc?.archived) {
        setLaunchNotice({kind: 'archived', id: serverDoc.id, title: serverDoc.title, doc: serverDoc});
      } else if (serverDoc) {
        // Existe pero no venía en la lista (p. ej. más de 150 documentos): abrirlo.
        commitStore(prev => (prev.docs.some(doc => doc.id === serverDoc.id)
          ? prev
          : {...prev, docs: [...prev.docs, serverDoc]}));
        location.hash = `#doc-${serverDoc.id}`;
      } else {
        setLaunchNotice({kind: 'missing', id: missingId});
      }
    }).catch(() => {
      if (!cancelled) setLaunchNotice({kind: 'missing', id: missingId});
    });
    return () => { cancelled = true; };
  }, [commitStore]);

  // Enlace compartido a algo que esta persona no puede ver en Discord.
  useEffect(() => {
    const deniedKind = window.__BARDO_LAUNCH_DENIED__;
    if (!deniedKind) return;
    window.__BARDO_LAUNCH_DENIED__ = null;
    setLaunchNotice({kind: 'denied', target: deniedKind});
  }, []);

  // Tarjeta antigua de /doc-new con título y un borrador sin terminar: preguntar.
  useEffect(() => {
    const pendingTitle = window.__BARDO_PENDING_NEW_TITLE__;
    if (!pendingTitle) return;
    window.__BARDO_PENDING_NEW_TITLE__ = null;
    const existing = readDraft();
    if (existing) setModal({type: 'new-doc-choice', draft: existing, title: pendingTitle});
  }, []);

  const captureBodyOffset = useCallback(() => {
    const body = document.querySelector('.route-active .doc-body');
    if (!body) return null;
    const bodyTop = body.getBoundingClientRect().top + window.scrollY;
    return window.scrollY - bodyTop;
  }, []);

  const go = useCallback((hash, {preserveBody = false, restore = null, skipTransition = false, replace = false} = {}) => {
    scrollMemory.current.set(routeRef.current.key, window.scrollY);
    skipNextRouteAnimation.current = skipTransition;
    if (preserveBody) pendingRestore.current = {kind: 'body', target: hash.replace(/^#/, ''), offset: captureBodyOffset() ?? 0};
    else if (restore) pendingRestore.current = {kind: 'absolute', target: hash.replace(/^#/, ''), y: restore};
    else pendingRestore.current = {kind: 'absolute', target: hash.replace(/^#/, ''), y: 0};
    if (replace) {
      history.replaceState(null, '', hash);
      setRoute(parseRoute());
    } else if (location.hash === hash) setRoute(parseRoute());
    else location.hash = hash;
  }, [captureBodyOffset]);

  // Al arrancar: la zona horaria del dispositivo define la del servidor si aún
  // no tiene una, y «Al abrir Bardo: lo último que usaste» salta a ese módulo.
  const bootHandled = useRef(false);
  useEffect(() => {
    if (bootHandled.current) return;
    bootHandled.current = true;
    void reportDetectedTimeZone();
    if (getStartModulePreference() === 'last' && routeRef.current.type === 'home') {
      const target = lastModuleHash();
      if (target) go(target, {replace: true, skipTransition: true});
    }
  }, [go]);

  // Cambios que llegan del motor de sincronización (conflictos, normalizaciones…).
  useEffect(() => {
    if (!window.__bardoSubscribeDocs) return undefined;
    return window.__bardoSubscribeDocs(event => {
      if (event?.type === 'conflict') {
        const copyId = newLocalId();
        const now = new Date().toISOString();
        let copyTitle = '';
        commitStore(prev => {
          const current = prev.docs.find(d => d.id === event.id) || event.localDoc;
          if (!current) return prev;
          copyTitle = `${current.title || 'Sin título'} (copia en conflicto)`;
          const copy = {
            ...current,
            id: copyId,
            title: copyTitle,
            // Un conflicto nunca debe ampliar los permisos del documento original.
            ...(privateSpace() && {space: 'personal', role: 'owner', ownerId: null, linkAccess: 'none'}),
            serverUpdatedAt: null,
            origin: 'Copia en conflicto',
            archived: false,
            archivedAt: null,
            importStatus: 'ready',
            hasSource: false,
            createdAt: now,
            updatedAt: now,
          };
          const docsNext = prev.docs.map(d => (d.id === event.id && event.serverDoc ? {...event.serverDoc} : d));
          return {...prev, docs: [copy, ...docsNext]};
        });
        conflictCopiesRef.current.set(event.id, copyId);
        bumpRevision([event.id]);
        const editing = routeRef.current.type === 'edit' && routeRef.current.id === event.id;
        showToast(`Otra persona editó este documento al mismo tiempo. Guardamos tu versión como «${copyTitle}»${privateSpace() ? ' en Personal' : ''}.`);
        if (editing) go(`#edit-${copyId}`, {skipTransition: true});
        return;
      }
      if (event?.type === 'saved' && event.document?.id) {
        const saved = event.document;
        commitStore(prev => {
          let touched = false;
          const docsNext = prev.docs.map(d => {
            if (d.id !== event.id) return d;
            touched = true;
            return {
              ...d,
              ...(privateSpace() && saved.role && {role: saved.role}),
              updatedAt: saved.updatedAt || d.updatedAt,
              serverUpdatedAt: saved.updatedAt || d.serverUpdatedAt || null,
              updatedByName: saved.updatedByName || d.updatedByName,
            };
          });
          return touched ? {...prev, docs: docsNext} : prev;
        });
        return;
      }
      if (event?.type === 'replace' && Array.isArray(event.docs) && event.docs.length) {
        const incoming = new Map(event.docs.map(doc => [doc.id, doc]));
        commitStore(prev => ({
          ...prev,
          docs: prev.docs.map(d => (incoming.has(d.id) ? {...incoming.get(d.id), archived: d.archived} : d)),
        }));
        bumpRevision([...incoming.keys()]);
        return;
      }
      if (event?.type === 'refresh' && Array.isArray(event.docs)) {
        // Biblioteca recuperada tras arrancar sin conexión.
        const incoming = new Map(event.docs.map(doc => [doc.id, doc]));
        const removed = new Set(event.removedIds);
        const replaced = [];
        commitStore(prev => {
          const known = new Set(prev.docs.map(d => d.id));
          const docsNext = prev.docs.filter(d => !removed.has(d.id)).map(d => {
            if (!incoming.has(d.id)) return d;
            replaced.push(d.id);
            return {...incoming.get(d.id)};
          });
          const added = event.docs.filter(doc => !known.has(doc.id));
          return {...prev, docs: [...added, ...docsNext]};
        });
        if (replaced.length) bumpRevision(replaced);
        return;
      }
      if (event?.type === 'recreated' && event.oldId && event.newId) {
        // Sin acceso al documento original (403): el trabajo se guarda como uno nuevo.
        redirectsRef.current.set(event.oldId, event.newId);
        commitStore(prev => {
          const current = prev.docs.find(d => d.id === event.oldId);
          const recreated = {
            ...(current || event.doc),
            ...event.doc,
            id: event.newId,
            origin: 'Recuperado en Bardo',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            serverUpdatedAt: null,
          };
          return {...prev, docs: [recreated, ...prev.docs.filter(d => d.id !== event.oldId)]};
        });
        showToast(privateSpace() ? 'El permiso de edición cambió. Guardamos tus cambios en Personal.' : 'Ya no tienes acceso a ese documento. Guardamos tus cambios en un documento nuevo.');
        const viewing = routeRef.current.id === event.oldId;
        if (viewing) go(`#${routeRef.current.type === 'edit' ? 'edit' : 'doc'}-${event.newId}`, {skipTransition: true});
        return;
      }
      if (event?.type === 'parked-changed' || event?.type === 'parked') {
        setParkedChanges(window.__bardoParkedChanges?.() || []);
        return;
      }
      if (event?.type === 'import-failed' && event.id) {
        // El archivo no se pudo leer: mostrar el error con salida, no "Procesando…".
        commitStore(prev => ({
          ...prev,
          docs: prev.docs.map(d => (d.id === event.id && d.importStatus === 'pending'
            ? {...d, importStatus: 'failed', importError: event.message || ''}
            : d)),
        }));
        return;
      }
      if (event?.type === 'archive-failed' && event.id) {
        // Sin permiso para archivar/restaurar: volver al estado del servidor.
        commitStore(prev => ({
          ...prev,
          docs: prev.docs.map(d => (d.id === event.id
            ? {...d, archived: Boolean(event.archived), archivedAt: event.archived ? d.archivedAt : null}
            : d)),
        }));
        return;
      }
      if (event?.type === 'offline-boot') {
        showToast('Sin conexión con Bardo. Te mostramos lo guardado en este dispositivo y seguiremos intentando conectar.');
        return;
      }
      if (event?.type === 'storage-warning') warnStorageFull();
    });
  }, [bumpRevision, commitStore, go, showToast]);

  // Errores de sincronización visibles fuera del editor (biblioteca, lector).
  useEffect(() => {
    let offlineNotified = false;
    const onStatus = event => {
      const detail = event.detail || {};
      if (detail.scope !== 'docs') return;
      if (detail.state === 'saved') {
        offlineNotified = false;
        setHistoryRevision(n => n + 1);
      }
      if (detail.state === 'offline' && !offlineNotified) {
        offlineNotified = true;
        showToast('Sin conexión con Bardo. Tus cambios quedan guardados en este dispositivo y se enviarán cuando vuelva la conexión.');
      }
      if (detail.state === 'error' && detail.message) showToast(detail.message);
    };
    window.addEventListener('bardo-sync-status', onStatus);
    return () => window.removeEventListener('bardo-sync-status', onStatus);
  }, [showToast]);

  useEffect(() => {
    const onHash = () => {
      const nextRoute = parseRoute();
      if (window.__bardoBeforeNavigate?.(nextRoute) === false) {
        const previous = routeRef.current;
        const hash = previous.key === 'library' ? 'docs' : previous.key;
        history.replaceState(null, '', `#${encodeURI(hash)}`);
        return;
      }
      scrollMemory.current.set(routeRef.current.key, window.scrollY);
      if (nextRoute.type === 'library' || nextRoute.type === 'home') {
        if (lastOpenedRef.current) setLastOpened(lastOpenedRef.current);
        setDraft(readDraft());
      }
      // Una sola animación para todo cambio de vista: la vista que entra hace
      // route-enter (CSS). Sin View Transitions: fundían también el header y se
      // sumaban a la animación de la vista.
      setRoute(nextRoute);
    };
    window.addEventListener('hashchange', onHash);
    if (!location.hash) history.replaceState(null, '', '#home');
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useLayoutEffect(() => {
    routeRef.current = route;
    let bodyObserver;
    const frame = requestAnimationFrame(() => {
      const pending = pendingRestore.current;
      if (pending && pending.target === route.key) {
        if (pending.kind === 'body') {
          const root = document.querySelector('.app-root');
          const restoreBody = () => {
            if (pendingRestore.current !== pending) {
              bodyObserver?.disconnect();
              return;
            }
            const body = root.querySelector('.route-active .doc-body');
            if (!body) return;
            const bodyTop = body.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, bodyTop + pending.offset));
            pendingRestore.current = null;
            bodyObserver?.disconnect();
          };
          // El lector puede seguir verificando el documento, o Suspense
          // mostrando el skeleton hasta que termine de descargarse el editor.
          bodyObserver = new MutationObserver(restoreBody);
          bodyObserver.observe(root, {childList: true, subtree: true});
          restoreBody();
          return;
        }
        window.scrollTo(0, pending.y || 0);
        pendingRestore.current = null;
        return;
      }
      const saved = scrollMemory.current.get(route.key);
      window.scrollTo(0, saved ?? 0);
    });
    skipNextRouteAnimation.current = false;
    return () => {
      cancelAnimationFrame(frame);
      bodyObserver?.disconnect();
    };
  }, [route]);

  useEffect(() => {
    if (route.type !== 'doc' || !currentDoc) return;
    const key = lastOpenedKey();
    let timer;
    let position;
    const flush = () => {
      clearTimeout(timer);
      if (!position || key !== lastOpenedKey() || !visibility.accepts(currentDoc)) return;
      try { localStorage.setItem(key, JSON.stringify(position)); } catch {}
      position = null;
    };
    const onScroll = () => {
      const body = document.querySelector('.route-active .doc-body');
      const offset = body ? -body.getBoundingClientRect().top : 0;
      position = {id: currentDoc.id, offset, at: Date.now()};
      lastOpenedRef.current = position;
      clearTimeout(timer);
      timer = setTimeout(flush, 180);
    };
    const onHidden = () => { if (document.hidden) flush(); };
    onScroll();
    window.addEventListener('scroll', onScroll, {passive: true});
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHidden);
      flush();
    };
  }, [route.type, currentDoc?.id, visibility]);

  const updateDoc = useCallback((id, patch) => {
    const actorName = patch.updatedByName || currentEditorName();
    commitStore(prev => ({
      ...prev,
      docs: prev.docs.map(doc => doc.id === id ? {
        ...doc,
        ...patch,
        updatedAt: patch.updatedAt || new Date().toISOString(),
        ...(actorName ? {updatedByName: actorName} : {}),
      } : doc)
    }));
  }, [commitStore]);

  /** Guardado del editor. Un snapshot de una revisión antigua (tras un conflicto) va a la copia. */
  const saveEditorSnapshot = useCallback((docId, revision, snapshot) => {
    const redirected = redirectsRef.current.get(docId);
    const current = revisionsRef.current[docId] || 0;
    const conflict = !redirected && revision !== current;
    const targetId = redirected || (conflict ? conflictCopiesRef.current.get(docId) : docId);
    if (!targetId || !storeRef.current.docs.some(doc => doc.id === targetId)) return false;
    const savedSnapshot = conflict ? {...snapshot, title: `${snapshot.title || 'Sin título'} (copia en conflicto)`} : snapshot;
    updateDoc(targetId, savedSnapshot);
    if (lastPersistOkRef.current) {
      clearJournal(targetId);
      return true;
    }
    return writeJournal({docId: targetId, snapshot: savedSnapshot,
      baseUpdatedAt: window.__bardoDocsSync?.baseFor?.(targetId) ?? null, at: Date.now()});
  }, [updateDoc]);

  const journalEditorSnapshot = useCallback((docId, revision, snapshot) => {
    if (redirectsRef.current.has(docId)) return;
    if ((revisionsRef.current[docId] || 0) !== revision) return;
    writeJournal({
      docId,
      snapshot,
      baseUpdatedAt: window.__bardoDocsSync?.baseFor?.(docId) ?? null,
      at: Date.now(),
    });
  }, []);

  const duplicateDoc = useCallback(id => {
    const source = storeRef.current.docs.find(doc => doc.id === id);
    if (!source) return;
    const personal = isPersonalDoc(source) || privateSpace();
    const copy = {
      ...source,
      id: newLocalId(),
      title: `${source.title || 'Sin título'} (copia)`,
      // Una copia de algo compartido contigo es tuya: queda en tu espacio personal.
      space: personal ? 'personal' : 'channel',
      role: personal ? 'owner' : null,
      linkAccess: personal ? 'none' : null,
      ownerId: null,
      createdByName: currentEditorName() || source.createdByName,
      updatedByName: currentEditorName() || source.updatedByName,
      // Nunca confirmada por el servidor: no heredar la marca del original.
      serverUpdatedAt: null,
      builtin: false,
      stress: false,
      archived: false,
      archivedAt: null,
      importStatus: 'ready',
      hasSource: false,
      origin: 'Duplicado en Bardo',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    commitStore(prev => ({...prev, docs: [copy, ...prev.docs]}));
    showToast(personal ? 'Copia guardada en Personal' : 'Documento duplicado');
    go(`#doc-${copy.id}`);
  }, [commitStore, go, showToast]);

  const uploadingRef = useRef(false);
  const uploadDocument = useCallback(async file => {
    if (uploadingRef.current) {
      showToast('Ya se está subiendo un archivo. Espera a que termine para subir otro.');
      return;
    }
    uploadingRef.current = true;
    setUploading(true);
    try {
      showToast(`Subiendo «${file?.name || 'archivo'}»…`);
      const imported = await convertDocumentFile(file);
      const now = new Date().toISOString();
      const doc = {
        id: newLocalId(),
        title: imported.title,
        description: '',
        body: markdownToHtml(imported.markdown, imported.title),
        origin: 'Subido a Bardo',
        sourceName: imported.sourceName,
        space: personalWorkspace() ? 'personal' : routeRef.current.type === 'library' ? routeRef.current.space || 'channel' : 'channel',
        createdAt: now,
        updatedAt: now,
        createdByName: currentEditorName(),
        updatedByName: currentEditorName(),
        builtin: false,
        stress: false,
      };
      commitStore(prev => ({...prev, docs: [doc, ...prev.docs]}));
      showToast(isPersonalDoc(doc) ? 'Documento personal creado a partir del archivo' : 'Documento creado a partir del archivo');
      if (!isPersonalDoc(doc)) setSharePromptDocId(doc.id);
      go(`#doc-${doc.id}`);
    } catch (error) {
      console.error('Bardo Docs: no se pudo subir el documento', error);
      // Solo mensajes propios en español (ImportError); nunca el texto de pdf.js.
      showToast(error?.userMessage || 'No pudimos leer este archivo. Puede estar dañado o en un formato que Bardo no reconoce.');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  }, [commitStore, go, showToast]);

  const deleteDoc = useCallback(async (id, action = 'archive') => {
    setModal(null);
    // Al salir del documento se vuelve a la biblioteca de su espacio.
    const backHash = libraryHashFor(storeRef.current.docs.find(doc => doc.id === id));
    if (action === 'remove-failed-import') {
      // Importación que no se pudo leer: archivar y luego eliminar definitivamente.
      commitStore(prev => ({
        ...prev,
        docs: prev.docs.map(doc => doc.id === id ? {...doc, archived: true, archivedAt: new Date().toISOString()} : doc),
      }));
      if (routeRef.current.id === id) go(backHash);
      if (!window.__bardoDeleteDocumentPermanent) {
        commitStore(prev => ({...prev, docs: prev.docs.filter(doc => doc.id !== id)}));
        showToast('Documento eliminado');
        return;
      }
      try {
        const settled = await window.__bardoSettleDocument?.(id);
        if (settled === false) throw new Error('No pudimos conectar con Bardo. El documento quedó archivado: vuelve a intentarlo desde Archivados.');
        await window.__bardoDeleteDocumentPermanent(id);
        commitStore(prev => ({
          ...prev,
          docs: prev.docs.filter(doc => doc.id !== id),
          deletedIds: [...new Set([...(prev.deletedIds || []), id])],
        }));
        showToast('Documento eliminado');
      } catch (error) {
        showToast(error?.status === 403
          ? 'Lo archivamos, pero solo quien subió el archivo o quien modera el canal puede eliminarlo definitivamente.'
          : (error?.message || 'No se pudo eliminar el documento. Inténtalo de nuevo.'));
      }
      return;
    }
    if (action === 'permanent-delete') {
      if (window.__bardoDeleteDocumentPermanent) {
        try {
          await window.__bardoDeleteDocumentPermanent(id);
        } catch (error) {
          console.error('Bardo Docs: no se pudo eliminar definitivamente', error);
          showToast(error?.message || 'No se pudo eliminar el documento. Inténtalo de nuevo.');
          return;
        }
      }
      commitStore(prev => ({
        ...prev,
        docs: prev.docs.filter(doc => doc.id !== id),
        deletedIds: [...new Set([...(prev.deletedIds || []), id])],
      }));
      setHistoryRevision(n => n + 1);
      showToast('Documento eliminado');
      if (routeRef.current.id === id) go(backHash);
      return;
    }

    // Archivar: el motor de sincronización envía DELETE /api/docs/:id (= archivar).
    commitStore(prev => ({
      ...prev,
      docs: prev.docs.map(doc => doc.id === id ? {
        ...doc,
        archived: true,
        archivedAt: new Date().toISOString(),
      } : doc),
    }));
    showToast('Documento archivado');
    if (routeRef.current.type !== 'library') go(backHash);
  }, [commitStore, go, showToast]);

  const restoreDoc = useCallback(id => {
    commitStore(prev => ({
      ...prev,
      docs: prev.docs.map(doc => doc.id === id ? {
        ...doc,
        archived: false,
        archivedAt: null,
      } : doc),
    }));
    showToast('Documento restaurado');
  }, [commitStore, showToast]);

  /**
   * Documento nuevo en un espacio ('channel' o 'personal'): hoja en blanco,
   * salvo que el usuario elija seguir su borrador.
   */
  const startNewDoc = useCallback((space = 'channel') => {
    const target = space === 'personal' || personalWorkspace() ? 'personal' : 'channel';
    if (target === 'channel' && workspaceReadOnly()) return;
    const existing = readDraft();
    if (existing) {
      setModal({type: 'new-doc-choice', draft: existing, space: target});
      return;
    }
    try { localStorage.removeItem(draftKey()); } catch {}
    setDraft(null);
    setNewDocSpace(target);
    setNewDocNonce(n => n + 1);
    go('#new');
  }, [go]);

  // Bardo para escritorio: «Nuevo documento» (⌘N) del menú nativo usa el mismo
  // camino que el botón, con su aviso de borrador pendiente.
  useEffect(() => {
    const onDesktopCommand = event => { if (event.detail === 'new-document') startNewDoc('channel'); };
    window.addEventListener('bardo:desktop-command', onDesktopCommand);
    return () => window.removeEventListener('bardo:desktop-command', onDesktopCommand);
  }, [startNewDoc]);

  const continueDraft = useCallback(() => {
    setModal(null);
    setNewDocSpace(personalWorkspace() ? 'personal' : docSpace(readDraft()));
    go('#new');
  }, [go]);

  const discardDraftAndStart = useCallback((title, space = 'channel') => {
    setModal(null);
    setNewDocSpace(personalWorkspace() ? 'personal' : space);
    try {
      if (title) {
        localStorage.setItem(draftKey(), JSON.stringify({title, description: '', body: '<p><br></p>', updatedAt: new Date().toISOString()}));
      } else {
        localStorage.removeItem(draftKey());
      }
    } catch {}
    setDraft(null);
    setNewDocNonce(n => n + 1);
    showToast('Borrador descartado');
    go('#new');
  }, [go, showToast]);

  /** Marcar una tarea en el lector (se reaplica sola si otra persona editó a la vez). */
  const toggleChecklistInReader = useCallback((id, body, op) => {
    const prevDoc = storeRef.current.docs.find(doc => doc.id === id);
    updateDoc(id, {body});
    if (op && Number.isInteger(op.index) && op.index >= 0) {
      try {
        window.__bardoNoteChecklistToggle?.(id, op, prevDoc);
      } catch {}
    }
  }, [updateDoc]);

  const publishDoc = useCallback(async (id, options = {}) => {
    setModal(null);
    if (!window.__bardoPublishDocument) {
      showToast('Para compartir en el canal, abre Bardo en Discord.');
      return;
    }
    try {
      await window.__bardoPublishDocument(id, options);
      setSharePromptDocId(current => (current === id ? null : current));
      showToast(`Documento compartido en ${channelLabel()}`);
    } catch (error) {
      console.error('Bardo Docs: no se pudo enviar el documento al canal', error);
      showToast(error?.message || 'No se pudo compartir el documento en el canal. Inténtalo de nuevo.');
    }
  }, [showToast]);

  const exportDoc = useCallback(async (doc, format) => {
    const label = EXPORT_FORMAT_LABELS[format] || 'el archivo';
    if (!window.__bardoExportLink) {
      // Fuera de Discord (desarrollo): solo el texto con formato, generado aquí.
      if (format === 'md') {
        downloadFile(`${documentFileStem(doc)}.md`, 'text/markdown;charset=utf-8', documentMarkdown(doc));
        showToast('Archivo .md descargado');
      } else {
        showToast('Para descargar en PDF o Word, abre Bardo en Discord.');
      }
      return;
    }
    showToast(`Preparando ${label}…`);
    try {
      const {url} = await window.__bardoExportLink(doc.id, format);
      const opened = await openExternalUrl(url);
      showToast(opened
        ? 'Abriendo la descarga en tu navegador…'
        : 'Discord no abrió el navegador. Vuelve a intentarlo y acepta el aviso de enlace externo.');
    } catch (error) {
      console.error(`Bardo Docs: no se pudo exportar ${format}`, error);
      showToast(error?.message || `No pudimos preparar ${label}. Inténtalo de nuevo.`);
    }
  }, [showToast]);

  const downloadOriginal = useCallback(async id => {
    if (!window.__bardoDownloadOriginal) {
      showToast('Para descargar el archivo original, abre Bardo en Discord.');
      return;
    }
    try {
      const result = await window.__bardoDownloadOriginal(id);
      if (result?.url) {
        const opened = await openExternalUrl(result.url);
        showToast(opened ? 'Abriendo el archivo original en tu navegador…' : 'Discord no abrió el navegador. Vuelve a intentarlo.');
      } else {
        showToast('Descargando el archivo original…');
      }
    } catch (error) {
      showToast(error?.message || 'No pudimos descargar el archivo original. Inténtalo de nuevo.');
    }
  }, [showToast]);

  /**
   * Guardar el acta de una reunión en Documentos. Si el acta ya existe y fue
   * editada en Documentos, pregunta antes de reemplazarla (por defecto, copia).
   * `mode`: 'auto' | 'replace' | 'copy'.
   */
  const saveMinutesDoc = useCallback((docData, mode = 'auto') => {
    // El id es estable por reunión: guardar de nuevo actualiza la misma acta.
    const id = docData?.id || newLocalId();
    const existing = storeRef.current.docs.find(doc => doc.id === id) || null;
    const editorName = currentEditorName();
    if (existing && !canEditDoc(existing)) {
      showToast('No tienes permiso para cambiar este documento.');
      return;
    }
    const generated = buildMinutesDoc({...docData, id}, {existing, editorName});
    const decision = mode === 'auto'
      ? planMinutesSave({existing, generatedBody: generated.body, lastGeneratedHash: readMinutesHash(id)})
      : mode;
    if (decision === 'confirm') {
      setModal({type: 'minutes-edited', docData: {...docData, id}, title: existing?.title});
      return;
    }
    const doc = decision === 'copy'
      ? buildMinutesCopy({...docData, id}, {id: newLocalId(), editorName})
      : generated;
    if (personalWorkspace()) doc.space = 'personal';
    commitStore(prev => ({...prev, docs: [doc, ...(prev.docs || []).filter(d => d.id !== doc.id)]}));
    rememberMinutesHash(doc.id, minutesContentHash(doc.body));
    setModal(null);
    const isAgenda = docData?.origin === AGENDA_DOC_ORIGIN;
    showToast(decision === 'copy'
      ? `Guardamos ${isAgenda ? 'la agenda' : 'el acta'} como un documento nuevo. Tu versión editada sigue igual.`
      : `${isAgenda ? 'Agenda' : 'Acta'} ${existing ? 'actualizada' : 'guardada'} en Documentos`);
    go(`#doc-${doc.id}`);
  }, [commitStore, go, showToast]);

  /**
   * Agenda de una reunión → tarjeta en el canal. Se regenera desde la reunión
   * salvo que alguien la haya editado en Documentos: entonces se comparte esa versión.
   */
  const shareMeetingDoc = useCallback(docData => {
    if (!window.__bardoPublishDocument) {
      showToast('Para compartir en el canal, abre Bardo en Discord.');
      return;
    }
    const existing = storeRef.current.docs.find(doc => doc.id === docData.id) || null;
    const generated = buildMinutesDoc(docData, {existing, editorName: currentEditorName()});
    const decision = planMinutesSave({existing, generatedBody: generated.body, lastGeneratedHash: readMinutesHash(docData.id)});
    if (decision !== 'confirm' && existing?.body !== generated.body) {
      commitStore(prev => ({...prev, docs: [generated, ...(prev.docs || []).filter(d => d.id !== generated.id)]}));
      rememberMinutesHash(generated.id, minutesContentHash(generated.body));
    }
    setModal({type: 'share', docId: docData.id, plannerSessionId: docData.plannerSessionId || null});
  }, [commitStore, showToast]);

  const retryParkedChanges = useCallback(async () => {
    if (!window.__bardoRetryParked) return;
    showToast('Enviando cambios…');
    const remaining = await window.__bardoRetryParked();
    setParkedChanges(window.__bardoParkedChanges?.() || []);
    showToast(remaining
      ? (remaining === 1
        ? 'Queda 1 cambio sin enviar. Se enviará cuando abras Bardo en el canal de ese documento.'
        : `Quedan ${remaining} cambios sin enviar. Se enviarán cuando abras Bardo en el canal de esos documentos.`)
      : 'Cambios enviados');
  }, [showToast]);

  const discardParkedChanges = useCallback(() => {
    setModal(null);
    const discarded = window.__bardoDiscardParked?.() || 0;
    setParkedChanges(window.__bardoParkedChanges?.() || []);
    if (discarded) showToast(discarded === 1 ? 'Se descartó 1 cambio sin enviar' : `Se descartaron ${discarded} cambios sin enviar`);
  }, [showToast]);

  const restoreFromNotice = useCallback(() => {
    const notice = launchNotice;
    setLaunchNotice(null);
    if (!notice?.doc) return;
    const local = notice.doc;
    commitStore(prev => (prev.docs.some(doc => doc.id === local.id)
      ? prev
      : {...prev, docs: [...prev.docs, local]}));
    restoreDoc(local.id);
    go(`#doc-${local.id}`);
  }, [commitStore, go, launchNotice, restoreDoc]);

  const openDoc = useCallback((id, fromContinue = false) => {
    const target = `#doc-${id}`;
    if (fromContinue && lastOpened?.id === id) {
      pendingRestore.current = {kind: 'body', target: `doc-${id}`, offset: lastOpened.offset || 0};
      location.hash = target;
    } else go(target);
  }, [go, lastOpened]);

  const filteredDocs = useMemo(() => {
    if (!historyPage || (historyPage.state === 'error' && !historyPage.rows.length)) return filterDocumentsByQuery(sortedDocs, query);
    if (historyPage.state === 'denied') return [];
    const pending = window.__bardoDocsSync?.pending;
    const local = filterDocumentsByQuery(sortedDocs.filter(doc => pending?.has(doc.id)), query);
    const ids = new Set(local.map(doc => doc.id));
    const deleted = new Set(store.deletedIds);
    return [...local, ...historyPage.rows.filter(row => visibility.accepts(row) && !ids.has(row.id) && !pending?.has(row.id) && !deleted.has(row.id))];
  }, [historyPage, sortedDocs, query, store.deletedIds, restrictions, visibility]);

  // "Continuar lectura" solo para un documento que de verdad se abrió antes.
  const continueDoc = lastOpened?.id && docsById.has(lastOpened.id) && !docsById.get(lastOpened.id).archived
    ? docsById.get(lastOpened.id)
    : null;

  const loadLibraryDocument = useCallback(async id => {
    const local = storeRef.current.docs.find(item => item.id === id);
    const entry = window.__bardoDocsSync?.pending?.get(id);
    if (!window.__bardoFetchDocument || (entry?.doc?.id.startsWith('local-') && !entry.baseUpdatedAt && !entry.doc.serverUpdatedAt)) {
      return local && visibility.accepts(local) ? local : null;
    }
    const version = visibility.version();
    try {
      const loaded = await window.__bardoFetchDocument(id);
      if (!loaded) {
        visibility.denyId(id);
        const pending = window.__bardoDocsSync?.pending;
        commitStore(prev => ({...prev, docs: prev.docs.filter(item => item.id !== id || pending?.has(id))}));
        setHistoryRevision(n => n + 1);
        showToast('Este documento ya no está disponible.');
        return null;
      }
      if (!visibility.grant(docSpace(loaded), [id], version)) return null;
      commitStore(prev => ({
        ...prev,
        docs: [...prev.docs.filter(item => item.id !== id), loaded],
      }));
      return loaded;
    } catch (error) {
      if (!privateSpace() && local && visibility.accepts(local) && historyPage?.state === 'error' && !error.status) return local;
      showToast('No se pudo abrir el documento. Inténtalo de nuevo.');
      return null;
    }
  }, [commitStore, historyPage?.state, showToast, visibility]);

  const docAction = useCallback(async (action, targetDoc) => {
    const doc = targetDoc?.id ? targetDoc : await loadLibraryDocument(targetDoc);
    if (!doc) return;
    if (action === 'open') openDoc(doc.id);
    if (action === 'edit' && canEditDoc(doc)) go(`#edit-${doc.id}`, {preserveBody: route.type === 'doc'});
    if (action === 'duplicate') duplicateDoc(doc.id);
    if (action === 'archive') setModal({type: 'delete', docId: doc.id, action: 'archive'});
    if (action === 'restore') restoreDoc(doc.id);
    if (action === 'permanent-delete') setModal({type: 'delete', docId: doc.id, action: 'permanent-delete'});
    if (action === 'remove-failed-import') setModal({type: 'delete', docId: doc.id, action: 'remove-failed-import'});

    if (action === 'copy') {
      const copied = await copyTextToClipboard(documentPlainText(doc));
      if (copied) {
        showToast('Texto copiado');
      } else {
        showToast('No se pudo copiar automáticamente. Selecciona el texto y cópialo desde aquí.');
        setModal({type: 'text-preview', docId: doc.id});
      }
    }
    if (action === 'publish') {
      if (!window.__bardoPublishDocument) showToast('Para compartir en el canal, abre Bardo en Discord.');
      else setModal({type: 'share', docId: doc.id});
    }
    if (action === 'share-link') {
      // Un personal propio primero decide quién puede abrir el enlace.
      if (isPersonalDoc(doc) && docRole(doc) === 'owner') setModal({type: 'personal-share', docId: doc.id});
      else await shareBardoLinkWithFeedback('doc', {id: doc.id, title: doc.title, space: doc.space});
    }
    if (action === 'move-to-channel') setModal({type: 'move-to-channel', docId: doc.id});
    if (action === 'text-preview') setModal({type: 'text-preview', docId: doc.id});
    if (action === 'markdown') await exportDoc(doc, 'md');
    if (action === 'pdf' || action === 'docx') await exportDoc(doc, action);
  }, [loadLibraryDocument, duplicateDoc, exportDoc, go, openDoc, restoreDoc, route.type, showToast]);

  /** Aplica la versión del servidor de un documento personal (enlace o espacio nuevos). */
  const adoptServerDoc = useCallback(serverDoc => {
    commitStore(prev => ({
      ...prev,
      docs: prev.docs.map(doc => (doc.id === serverDoc.id
        ? {...doc, space: serverDoc.space, role: serverDoc.role, linkAccess: serverDoc.linkAccess, ownerId: serverDoc.ownerId, serverUpdatedAt: serverDoc.serverUpdatedAt || doc.serverUpdatedAt}
        : doc)),
    }));
  }, [commitStore]);

  const setDocLinkAccess = useCallback(async (id, linkAccess) => {
    if (!window.__bardoSetDocumentLinkAccess) {
      // Sin Discord (modo local) no hay enlaces: se recuerda la elección aquí.
      commitStore(prev => ({...prev, docs: prev.docs.map(doc => (doc.id === id ? {...doc, linkAccess} : doc))}));
      return;
    }
    adoptServerDoc(await window.__bardoSetDocumentLinkAccess(id, linkAccess));
  }, [adoptServerDoc, commitStore]);

  const moveDocToChannel = useCallback(async id => {
    setModal(null);
    try {
      adoptServerDoc(await window.__bardoMoveDocumentToChannel(id));
      showToast(`Ahora está en ${channelLabel()}`);
    } catch (error) {
      showToast(error?.message || 'No se pudo llevar el documento a este canal. Inténtalo de nuevo.');
    }
  }, [adoptServerDoc, showToast]);

  const editorDocId = route.type === 'edit' ? currentDoc?.id : null;
  const editorRevision = editorDocId ? (revisions[editorDocId] || 0) : 0;
  useEffect(() => {
    if (route.type === 'new' && workspaceReadOnly() && newDocSpace !== 'personal') {
      go('#docs', {replace: true, skipTransition: true});
    }
    if (route.type === 'edit' && currentDoc && !canEditDoc(currentDoc)) {
      go(`#doc-${encodeURIComponent(currentDoc.id)}`, {replace: true, skipTransition: true});
    }
  }, [route.type, currentDoc, go, newDocSpace]);
  const showEditor = (route.type === 'new' && (!workspaceReadOnly() || newDocSpace === 'personal')) || (route.type === 'edit' && currentDoc && canEditDoc(currentDoc));
  const editorReadOnlyMessage = route.type === 'edit' && currentDoc?.importStatus === 'failed'
    ? 'No pudimos leer este archivo, así que no se puede editar. Ábrelo para descargar el original o eliminarlo.'
    : '';

  return (
    <main className="app-root"
      onKeyDownCapture={event => {
        if (!('keyboardNav' in event.currentTarget.dataset)) event.currentTarget.dataset.keyboardNav = '';
      }}
      onPointerDownCapture={event => {
        // Base UI controls can synthesize pointerdown on Enter.
        if (event.isTrusted) delete event.currentTarget.dataset.keyboardNav;
      }}>
      {(route.type === 'home' || route.type === 'library' || route.type === 'planner' || route.type === 'kanban' || route.type === 'voice' || (route.type === 'doc' && currentDoc)) && (
        <PersistentHeader
          route={route}
          doc={currentDoc}
          onBack={() => {
            if (route.type === 'planner' && route.tab && route.tab !== 'home') {
              go('#planner', {skipTransition: true});
            } else if (route.type === 'doc' && docReturn) {
              go(docReturn.hash, {skipTransition: true});
            } else {
              const hash = libraryHashFor(currentDoc);
              go(hash, {restore: scrollMemory.current.get(hash === '#docs' ? 'library' : hash.slice(1)) || 0});
            }
          }}
          onEdit={() => currentDoc && go(`#edit-${currentDoc.id}`, {preserveBody: true})}
          onAction={docAction}
          onOpenSettings={tab => setSettings({tab: tab || 'personal', open: true})}
          docReturn={route.type === 'doc' ? docReturn : null}
          onNavigateModule={href => go(href, {skipTransition: true})}
        />
      )}
      {recorder.panel}
      {settings && (
        <Suspense fallback={null}>
          <SettingsDialog
            open={settings.open}
            initialTab={settings.tab}
            remote={isPlannerRemoteEnabled()}
            onClose={() => setSettings(current => current ? {...current, open: false} : null)}
            onOpenChangeComplete={open => {
              if (!open) setSettings(current => current?.open ? current : null);
            }}
          />
        </Suspense>
      )}
      <ModuleBar
        active={moduleForRoute(route)}
        visible={routeShowsHubBar(route)}
        onNavigate={href => go(href, {skipTransition: true})}
      />
      {route.type === 'kanban' && (
        <ModuleEntry>
          <Suspense fallback={<ModuleSkeleton variant="board" label="Cargando tareas…" />}>
            <KanbanModule
              cardId={route.cardId}
              docs={personalWorkspace() ? activeDocs.filter(doc => docRole(doc) === 'owner') : channelActiveDocs}
              go={go}
              quickAddRequest={kanbanQuickAdd}
              onOpenDoc={(docId, returnHash) => {
                setDocReturn({hash: returnHash, label: 'Tarea'});
                go(`#doc-${docId}`);
              }}
            />
          </Suspense>
        </ModuleEntry>
      )}
      {route.type === 'home' && (
        <Home
          docs={activeDocs}
          draft={visibleDraft}
          continueDoc={continueDoc}
          onNewDoc={startNewDoc}
          onNewTask={() => {
            setKanbanQuickAdd(value => value + 1);
            go('#kanban', {skipTransition: true});
          }}
          onOpenDoc={openDoc}
        />
      )}
      {route.type === 'planner' && (
        <ModuleEntry>
          <Suspense fallback={!route.tab || route.tab === 'home'
              ? <ModuleSkeleton variant="meetings" label="Cargando reuniones…" />
              : <div className="mx-auto w-full max-w-2xl px-4 pt-2"><LoadingSkeleton variant="agenda" label="Cargando reuniones…" /></div>}>
            <PlannerModule
              initialTab={route.tab || 'home'}
              navigation={route}
              onSwitchTab={(tab) => {
                // An action URL is consumed once; Back must not create/open again.
                const options = {replace: route.tab === 'new' || route.tab?.startsWith('session:')};
                if (tab === 'home') go('#planner', options);
                else if (tab === 'agenda') go('#planner-agenda', options);
                else go(`#planner-${tab}`, options);
              }}
              onSaveDocToLibrary={(docData) => saveMinutesDoc(docData)}
              onShareDocToChannel={privateSpace() ? undefined : shareMeetingDoc}
            />
          </Suspense>
        </ModuleEntry>
      )}
      {route.type === 'library' && (
        <Library
          docs={filteredDocs}
          query={query}
          setQuery={setQuery}
          continueDoc={historyPage?.state === 'denied' ? null : continueDoc}
          onContinue={() => continueDoc && openDoc(continueDoc.id, true)}
          draft={visibleDraft}
          onContinueDraft={continueDraft}
          onOpen={openDoc}
          onNew={() => startNewDoc(librarySpace)}
          onUpload={uploadDocument}
          uploading={uploading}
          onDocAction={docAction}
          activeTab={libraryTab}
          onTabChange={setLibraryTab}
          activeCount={activeCount}
          historyPage={historyPage}
          archivedCount={archivedCount}
          space={librarySpace}
          spaceCounts={spaceCounts}
          onSpaceChange={space => go(SPACES[space].hash, {replace: true, skipTransition: true})}
          parkedChanges={parkedChanges}
          onRetryParked={retryParkedChanges}
          onDiscardParked={() => setModal({type: 'discard-parked'})}
        />
      )}

      {route.type === 'doc' && currentDoc && (
        <Reader
          doc={currentDoc}
          skipTransition={skipNextRouteAnimation.current}
          onChecklistChange={(body, op) => toggleChecklistInReader(currentDoc.id, body, op)}
          onSaveCopy={() => duplicateDoc(currentDoc.id)}
          showSharePrompt={!privateSpace() && sharePromptDocId === currentDoc.id && Boolean(window.__bardoPublishDocument)}
          onShare={() => publishDoc(currentDoc.id)}
          onDismissShare={() => setSharePromptDocId(null)}
          onRestore={() => restoreDoc(currentDoc.id)}
          onRemoveFailedImport={() => docAction('remove-failed-import', currentDoc)}
          onDownloadOriginal={() => downloadOriginal(currentDoc.id)}
        />
      )}

      {showEditor && (
        <Suspense fallback={<div className="document-shell"><LoadingSkeleton variant="reader" label="Abriendo el editor…" /></div>}>
        <BardoEditor
          key={route.type === 'new' ? `new:${newDocNonce}` : `${editorDocId}:${editorRevision}`}
          doc={route.type === 'new' ? null : currentDoc}
          voiceNotes={recorder.voiceNotes}
          isNew={route.type === 'new'}
          readOnly={route.type === 'edit' && isImportBlocked(currentDoc)}
          readOnlyMessage={editorReadOnlyMessage}
          remoteSync={isProduction}
          personal={route.type === 'new' ? newDocSpace === 'personal' : isPersonalDoc(currentDoc)}
          themeModeMenu={ThemeModeMenu}
          onBack={() => (route.type === 'new' || !editorDocId
            ? go(SPACES[route.type === 'new' ? newDocSpace : docSpace(currentDoc)].hash)
            : go(`#doc-${editorDocId}`, {preserveBody: true, skipTransition: true}))}
          onFinish={(snapshot) => {
            if (route.type === 'new' && isEmptyDocSnapshot(snapshot)) {
              // Nada escrito: no se crea un documento vacío "Sin título".
              try {
                localStorage.removeItem(draftKey());
              } catch {}
              setDraft(null);
              go(SPACES[newDocSpace].hash);
              return;
            }
            if (route.type === 'new') {
              const doc = {
                id: newLocalId(),
                ...snapshot,
                title: snapshot.title || 'Sin título',
                origin: 'Creado en Bardo',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                createdByName: currentEditorName(),
                updatedByName: currentEditorName(),
                builtin: false,
                stress: false,
                space: newDocSpace,
                ...(newDocSpace === 'personal' ? {role: 'owner', linkAccess: 'none'} : {}),
              };
              const nextStore = {...storeRef.current, docs: [doc, ...storeRef.current.docs]};
              // Keep the draft and editor mounted if creating the durable document fails.
              if (!saveStore(nextStore)) return false;
              commitStore(nextStore);
              try {
                localStorage.removeItem(draftKey());
              } catch {}
              setDraft(null);
              showToast(newDocSpace === 'personal' ? 'Documento personal creado' : 'Documento creado');
              if (newDocSpace !== 'personal') setSharePromptDocId(doc.id);
              go(`#doc-${doc.id}`);
            } else if (editorDocId) {
              if (!saveEditorSnapshot(editorDocId, editorRevision, snapshot)) return false;
              const targetId = redirectsRef.current.get(editorDocId) || editorDocId;
              go(`#doc-${targetId}`, {preserveBody: true, skipTransition: true});
            }
          }}
          onAutosave={(snapshot) => {
            if (route.type === 'new') return saveDraft({...snapshot, space: newDocSpaceRef.current});
            if (editorDocId) return saveEditorSnapshot(editorDocId, editorRevision, snapshot);
            return false;
          }}
          onJournal={(snapshot) => {
            if (route.type === 'new') saveDraft({...snapshot, space: newDocSpaceRef.current});
            else if (editorDocId) journalEditorSnapshot(editorDocId, editorRevision, snapshot);
          }}
          onOpenLink={(api) => {
            setLinkValue(api?.initialUrl || '');
            setModal({type: 'link', api});
          }}
        />
        </Suspense>
      )}

      {(route.type === 'doc' || route.type === 'edit') && !currentDoc && (
        <div className={waitingForDocument ? 'document-shell' : 'missing-state flex flex-col items-center justify-center py-20 text-center'}>
          {waitingForDocument ? (
            <LoadingSkeleton variant="reader" label="Cargando documento…" />
          ) : (
            <p role="status" className="text-base text-muted-foreground mb-4">
              {detailStatus?.id === missingDetailId && detailStatus?.state === 'error'
                ? 'No se pudo cargar el documento.'
                : privateSpace() ? 'Este documento ya no existe o no está disponible en este espacio.' : 'Este documento ya no existe o no está compartido en este canal.'}
            </p>
          )}
          {detailId && verifyDetail && detailStatus?.id === detailId && !waitingForDocument && (
            <Button variant="secondary" className="mb-2" onClick={() => setDetailRetry(n => n + 1)}>Reintentar</Button>
          )}
          <Button variant="secondary" className={waitingForDocument ? 'mt-4' : undefined} onClick={() => go('#docs')}>
            Volver a Documentos
          </Button>
        </div>
      )}

      <DeleteAlertDialog
        isOpen={modal?.type === 'delete'}
        doc={modal?.type === 'delete' ? docsById.get(modal.docId) : null}
        action={modal?.type === 'delete' ? modal.action : 'archive'}
        onConfirm={deleteDoc}
        onCancel={() => setModal(null)}
      />

      <InsertLinkModal
        isOpen={modal?.type === 'link'}
        isEditing={Boolean(modal?.type === 'link' && modal.api?.isEditing)}
        linkValue={linkValue}
        setLinkValue={setLinkValue}
        onApply={() => {
          modal?.api?.apply?.(linkValue);
          setModal(null);
        }}
        onRemove={() => {
          modal?.api?.remove?.();
          setModal(null);
        }}
        onOpenLink={() => {
          const raw = linkValue.trim();
          void openExternalUrl(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).then(opened => {
            if (!opened) showToast('No se pudo abrir el enlace. Inténtalo de nuevo.');
          });
        }}
        onCancel={() => {
          modal?.api?.cancel?.();
          setModal(null);
        }}
      />

      <TextPreviewModal
        isOpen={modal?.type === 'text-preview'}
        doc={modal?.type === 'text-preview' ? docsById.get(modal.docId) : null}
        onCopy={async text => {
          const copied = await copyTextToClipboard(text);
          showToast(copied ? 'Texto copiado' : 'No se pudo copiar. Mantén presionado el texto para seleccionarlo y copiarlo.');
        }}
        onCancel={() => setModal(null)}
      />

      <ShareConfirmDialog
        isOpen={modal?.type === 'share'}
        doc={modal?.type === 'share' ? docsById.get(modal.docId) : null}
        onConfirm={id => publishDoc(id, modal?.plannerSessionId ? {plannerSessionId: modal.plannerSessionId} : {})}
        onCancel={() => setModal(null)}
      />

      <PersonalShareDialog
        doc={modal?.type === 'personal-share' ? docsById.get(modal.docId) : null}
        onChangeAccess={setDocLinkAccess}
        onShareLink={doc => shareBardoLinkWithFeedback('doc', {id: doc.id, title: doc.title, space: doc.space})}
        canShareLink={Boolean(window.__BARDO_WEB__ || window.__BARDO_DISCORD_SDK__?.commands?.shareLink)}
        onClose={() => setModal(null)}
      />

      <MoveToChannelDialog
        doc={modal?.type === 'move-to-channel' ? docsById.get(modal.docId) : null}
        channel={channelLabel()}
        onConfirm={moveDocToChannel}
        onCancel={() => setModal(null)}
      />

      <NewDocChoiceDialog
        isOpen={modal?.type === 'new-doc-choice'}
        draft={modal?.type === 'new-doc-choice' ? modal.draft : null}
        onContinue={continueDraft}
        onStartNew={() => discardDraftAndStart(modal?.title || '', modal?.space)}
        onCancel={() => setModal(null)}
      />

      <MinutesEditedDialog
        isOpen={modal?.type === 'minutes-edited'}
        title={modal?.type === 'minutes-edited' ? modal.title : ''}
        isAgenda={modal?.type === 'minutes-edited' && modal.docData?.origin === AGENDA_DOC_ORIGIN}
        onCopy={() => saveMinutesDoc(modal?.docData, 'copy')}
        onReplace={() => saveMinutesDoc(modal?.docData, 'replace')}
        onCancel={() => setModal(null)}
      />

      <DiscardParkedDialog
        isOpen={modal?.type === 'discard-parked'}
        count={parkedChanges.length}
        onConfirm={discardParkedChanges}
        onCancel={() => setModal(null)}
      />

      <LaunchNoticeDialog
        notice={launchNotice}
        onRestore={restoreFromNotice}
        onClose={() => setLaunchNotice(null)}
      />

      <Toaster />
    </main>
  );
}


export default App;

