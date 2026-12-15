import {Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue} from '@/components/ui/select';

export function OptionSelect({items, value, onValueChange, disabled, ...triggerProps}) {
  return <Select items={items} value={value} onValueChange={onValueChange} disabled={disabled}>
    <SelectTrigger {...triggerProps}><SelectValue className="min-w-0 truncate" /></SelectTrigger>
    <SelectContent align="start" alignItemWithTrigger={false}>
      <SelectGroup>{items.map(item =>
        <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
      )}</SelectGroup>
    </SelectContent>
  </Select>;
}
