import { meetingIcs } from '@bardo/shared/planner/calendar-model.js';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { toast } from '@/ui';

export async function shareCalendarMeeting(meeting: Parameters<typeof meetingIcs>[0]) {
  const file = new File(Paths.cache, 'Reunión-' + Date.now() + '.ics');
  try {
    if (!await Sharing.isAvailableAsync()) throw new Error();
    file.create();
    file.write(meetingIcs(meeting));
    await Sharing.shareAsync(file.uri, {
      mimeType: 'text/calendar', UTI: 'com.apple.ical.ics', dialogTitle: 'Compartir reunión',
    });
  } catch {
    toast.error('No pudimos compartir el archivo de calendario. Inténtalo de nuevo.');
  } finally {
    if (file.exists) file.delete();
  }
}
