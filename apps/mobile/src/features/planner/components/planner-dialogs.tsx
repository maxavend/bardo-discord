// Diálogos de Reuniones montados una sola vez junto al Stack: aparecen sobre
// cualquier pantalla de la pestaña. EQUIPO: planner.
import { AudioSourcesDialog, CaptureDialog, DeleteSessionDialog, FinishMeetingDialog, RecordingSaveDialog } from './dialogs';

export function PlannerDialogs() {
  return (
    <>
      <CaptureDialog />
      <FinishMeetingDialog />
      <RecordingSaveDialog />
      <AudioSourcesDialog />
      <DeleteSessionDialog />
    </>
  );
}
