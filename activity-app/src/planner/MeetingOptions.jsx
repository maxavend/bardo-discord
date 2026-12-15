import {SegmentIndicator} from '@/components/ui/segment-indicator';
import {ToggleGroup} from '@/components/ui/toggle-group';
import {cn} from '@/lib/utils';

// A view or time stays selected when its button is pressed again.
export function MeetingOptions({value, onChange, segmented, className, children, ...props}) {
  return (
    <ToggleGroup value={value == null ? [] : [value]} onValueChange={([next]) => {
      if (next != null) onChange(next);
    }} className={cn(segmented && 'docs-filter', className)} {...props}>
      {segmented && <SegmentIndicator />}
      {children}
    </ToggleGroup>
  );
}
