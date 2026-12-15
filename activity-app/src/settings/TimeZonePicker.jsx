import {useMemo, useState} from 'react';
import {ChevronDown} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {Popover, PopoverContent, PopoverTrigger} from '@/components/ui/popover';
import {Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList} from '@/components/ui/command';
import {describeTimeZone, deviceTimeZone, listTimeZones, SUGGESTED_TIME_ZONES, timeZoneRegion} from './settings-client.js';

function TimeZoneItem({zone, selected, onPick, at}) {
  const region = timeZoneRegion(zone);
  const label = describeTimeZone(zone, at);
  return (
    <CommandItem
      value={`${zone} ${label} ${region}`}
      onSelect={() => onPick(zone)}
      data-checked={selected}
      className="cursor-pointer text-xs"
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{label}</span>
        {region && <span className="text-[11px] font-normal text-muted-foreground">{region}</span>}
      </span>
    </CommandItem>
  );
}

export function TimeZonePicker({value, inheritLabel, placeholder, onChange, disabled, id, at}) {
  const [open, setOpen] = useState(false);
  const zones = useMemo(() => listTimeZones(), []);
  const suggested = useMemo(() => {
    const device = deviceTimeZone();
    return [...new Set([value, device, ...SUGGESTED_TIME_ZONES].filter(zone => zone && zones.includes(zone)))];
  }, [zones, value]);
  const rest = useMemo(() => zones.filter(zone => !suggested.includes(zone)), [zones, suggested]);
  const label = value ? describeTimeZone(value, at) : (inheritLabel || placeholder);
  const pick = next => {
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={(
          <Button id={id} variant="outline" size="sm" disabled={disabled} className="h-8 max-w-[15rem] justify-between gap-2 px-3 text-xs font-medium">
            <span className="truncate">{label}</span>
            <ChevronDown width={12} height={12} aria-hidden="true" />
          </Button>
        )}
      />
      {/* Bajo el botón, alineado a su borde derecho; el alto se adapta al espacio disponible. */}
      <PopoverContent align="end" sideOffset={6} className="w-80 max-w-[calc(100vw-2rem)] overflow-hidden p-0">
        <Command className="flex max-h-[min(22rem,var(--available-height,22rem))] flex-col">
          <CommandInput placeholder="Buscar ciudad o región…" className="text-xs" />
          <CommandList className="max-h-none min-h-0 flex-1">
            <CommandEmpty>No encontramos esa zona horaria.</CommandEmpty>
            {inheritLabel && (
              <CommandGroup>
                <CommandItem value={`__inherit__ ${inheritLabel}`} onSelect={() => pick(null)} data-checked={!value} className="cursor-pointer text-xs">
                  {inheritLabel}
                </CommandItem>
              </CommandGroup>
            )}
            <CommandGroup heading="Sugeridas">
              {suggested.map(zone => <TimeZoneItem key={zone} zone={zone} selected={zone === value} onPick={pick} at={at} />)}
            </CommandGroup>
            <CommandGroup heading="Todas">
              {rest.map(zone => <TimeZoneItem key={zone} zone={zone} selected={zone === value} onPick={pick} at={at} />)}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
