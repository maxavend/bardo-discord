import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from '@/components/ui/select';

export function VoiceSelect({items, value, onValueChange, disabled, ...triggerProps}) {
  return <Select items={items} value={value} onValueChange={onValueChange} disabled={disabled}>
    <SelectTrigger {...triggerProps}><SelectValue className="truncate" /></SelectTrigger>
    <SelectContent className="voice-select-popup" align="start" alignItemWithTrigger={false}>
      <SelectGroup>{items.map(item =>
        <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
      )}</SelectGroup>
    </SelectContent>
  </Select>;
}
