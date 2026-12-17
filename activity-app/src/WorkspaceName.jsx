import {privateSpace, workspaceAccessLabel} from './private-workspace.js';
import {useState} from 'react';
import {ArrowLeft, ArrowRightLeft as ArrowRightArrowLeft, ChevronDown, Settings as Gear} from '@keyline-icons/react';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {BetaChip, BetaNote} from './BetaNotice.jsx';
import {useWorkspace} from './workspace.js';
import {channelPickerHref, goToChannelPicker, isWebApp} from './web/web-session.js';

/** Ícono del servidor de Discord; sin imagen, sus iniciales, como en Discord. */
function ServerIcon({name, src}) {
  const [failed, setFailed] = useState(false);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  return (
    <span className="workspace-icon" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : initials}
    </span>
  );
}

/**
 * Identidad del header: el símbolo de Bardo y, al lado, el espacio. En
 * escritorio, un chip con el canal (las pestañas ya dicen el módulo); en
 * móvil, solo el símbolo: el título del módulo pasa al menú, para que no
 * desborde el header, y sigue en el nombre accesible del botón. Los dos abren
 * el mismo menú: servidor, canal, el aviso de beta y los ajustes del canal.
 */
export function WorkspaceName({moduleLabel, onOpenSettings}) {
  const workspace = useWorkspace();
  const [open, setOpen] = useState(false);
  // Dónde estás: con nombre propio, «#canal en Servidor»; sin él, el nombre
  // ya es «#canal» y basta el servidor.
  const where = workspaceAccessLabel() || (workspace.customName && workspace.channelName
    ? `#${workspace.channelName}${workspace.guildName ? ` en ${workspace.guildName}` : ''}`
    : workspace.guildName);

  return (
    <span className="header-identity">
      <span className="workspace-mark" aria-hidden="true" />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={(
            <button type="button" className="workspace-chip" title={[workspace.displayName, where].filter(Boolean).join(' · ')}>
              {/* En móvil el símbolo va dentro del botón: se toca todo junto. */}
              <span className="workspace-mark workspace-chip-mark" aria-hidden="true" />
              <span className="workspace-chip-module">{moduleLabel}</span>
              <span className="workspace-chip-space">
                <span className="workspace-name">{workspace.displayName}</span>
              </span>
              <span className="sr-only">, espacio y ajustes</span>
              <ChevronDown className="workspace-chip-chevron" width={12} height={12} aria-hidden="true" />
            </button>
          )}
        />
        <PopoverContent align="start" sideOffset={8} className="workspace-popover w-80 gap-3 p-3">
          {moduleLabel && <p className="workspace-popover-module md:hidden">{moduleLabel}</p>}
          <div className="workspace-popover-head">
            {workspace.guildName
              ? <ServerIcon name={workspace.guildName} src={workspace.guildIcon} />
              : <span className="workspace-mark" aria-hidden="true" />}
            <span className="flex min-w-0 flex-col">
              <span className="workspace-popover-name">{workspace.displayName}</span>
              <span className="workspace-popover-where">{where || 'Sin Discord: todo queda en este dispositivo'}</span>
            </span>
          </div>
          <BetaNote className="md:hidden" />
          {isWebApp() && (
            <button type="button" className="workspace-popover-action" onClick={goToChannelPicker}>
              <ArrowRightArrowLeft width={16} height={16} aria-hidden="true" />
              {privateSpace() ? 'Espacios privados' : 'Mis servidores'}
            </button>
          )}
          {privateSpace() && (
            <a href={`/?private=${encodeURIComponent(privateSpace().id)}`} className="workspace-popover-action">
              <Gear width={16} height={16} aria-hidden="true" />
              {privateSpace().role === 'owner' && privateSpace().id !== 'personal' ? 'Miembros e invitaciones' : 'Ver espacio'}
            </a>
          )}
          {onOpenSettings && (
            <button type="button" className="workspace-popover-action" onClick={() => { setOpen(false); onOpenSettings('space'); }}>
              <Gear width={16} height={16} aria-hidden="true" />
              {workspace.channelName ? 'Ajustes de este canal' : 'Ajustes del espacio'}
            </button>
          )}
        </PopoverContent>
      </Popover>
      {isWebApp() && <a href={channelPickerHref()} className="workspace-account-home"><ArrowLeft width={16} height={16} aria-hidden="true" />{privateSpace() ? 'Espacios privados' : 'Mis servidores'}</a>}
      <span className="max-md:hidden"><BetaChip /></span>
    </span>
  );
}
