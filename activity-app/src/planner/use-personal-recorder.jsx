import {lazy, Suspense, useRef, useState} from 'react';
import {toast} from '@/lib/toast';
import {ModuleEntry} from '../loading/ModuleEntry.jsx';
import {ModuleSkeleton} from '../loading/LoadingSkeleton.jsx';
import {canRecordAudio} from './audio-sources.js';

const PersonalRecorder = lazy(() => import('./PersonalRecorder.jsx'));

export function usePersonalRecorder(userId, workspace = false) {
  const [view, setView] = useState(null);
  const [opened, setOpened] = useState(false);
  const session = useRef(null);
  if (session.current?.userId !== userId) {
    session.current = {userId, busy: false, afterSave: null, afterPick: null};
  }
  const finalFocus = useRef(null);
  const canRecord = Boolean(userId && canRecordAudio());
  if (!userId) return {panel: workspace && <p role="status" className="p-6">Abre tu cuenta para ver tus notas de voz.</p>};

  function open(nextView) {
    finalFocus.current = document.activeElement;
    setOpened(true);
    setView(nextView);
  }

  function record(afterSave) {
    if (session.current.busy) {
      toast('Termina la grabación en curso para crear otra nota.');
      return false;
    }
    session.current.afterSave = afterSave;
    open('source');
  }

  function pick(afterPick) {
    session.current.afterPick = afterPick;
    open('pick');
  }

  return {
    voiceNotes: {record: canRecord ? record : undefined, pick},
    panel: opened || workspace ? <ModuleEntry active={workspace}>
      <Suspense fallback={workspace ? <ModuleSkeleton variant="voice" label="Cargando notas de voz…" canRecord={canRecord} /> : null}>
        <PersonalRecorder key={userId} userId={userId} view={view} onViewChange={setView} workspace={workspace}
          canRecord={canRecord} session={session} finalFocus={finalFocus} onRecord={() => record()} />
      </Suspense>
    </ModuleEntry> : null,
  };
}
