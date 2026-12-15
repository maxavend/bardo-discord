import {displayMeetingTime} from './date-utils.js';
import { Button } from '@/components/ui/button';
import { ClockIcon, PlayIcon, XIcon } from '@/components/ui/animated-icons';
import { minutesUntilMeeting } from './session-assistant-engine.js';
import { MEETING_COPY, upcomingStartLabel } from './copy-tokens.js';

export function PlannerUpcomingBanner({
  plannerState,
  now,
  onStartSession,
  onDismiss,
  // Inside the meeting's own agenda the header already has "Iniciar reunión":
  // one primary action per view, so the notice is informational there.
  showStartAction = true,
  inLibrary = false,
}) {
  const firstBlock = (plannerState?.blocks || [])[0];
  const hasBlocks = Boolean(firstBlock);
  const minutesUntilStart = minutesUntilMeeting(plannerState, now);

  return (
    <div className={`w-full animate-in fade-in slide-in-from-top-2 duration-300 ${inLibrary ? '' : 'max-w-4xl mx-auto mb-2'}`}>
      <div className={`flex items-center justify-between gap-3 p-3 sm:py-2.5 sm:px-4 rounded-xl bg-primary/10 border border-primary/20 text-foreground ${inLibrary ? 'flex-wrap' : ''}`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <ClockIcon className="size-4 text-primary shrink-0" />
          <div className="flex items-center gap-1.5 flex-wrap text-xs sm:text-sm">
            <span className="font-semibold">{plannerState.title || 'La reunión programada'}</span>
            <span className="text-muted-foreground">{upcomingStartLabel(minutesUntilStart)} · {displayMeetingTime(plannerState)}</span>
            {firstBlock && (
              <span className="text-muted-foreground/80 hidden sm:inline">
                · Primer bloque: <strong className="text-foreground">{firstBlock.title}</strong> ({firstBlock.durationMinutes} min)
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {showStartAction && <Button
            variant="default"
            size={inLibrary ? 'lg' : 'sm'}
            onClick={onStartSession}
            disabled={!hasBlocks}
            title={hasBlocks ? undefined : MEETING_COPY.needsBlock}
            className={inLibrary ? 'planner-upcoming-start' : 'text-xs h-7 px-2.5 font-medium'}
          >
            <PlayIcon data-icon="inline-start" aria-hidden="true" className={inLibrary ? 'size-4' : 'size-3'} />
            <span>{MEETING_COPY.startMeeting}</span>
          </Button>}
          <Button
            variant="ghost"
            size={inLibrary ? 'icon-sm' : 'icon-xs'}
            aria-label="Cerrar aviso"
            onClick={onDismiss}
            className="text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
