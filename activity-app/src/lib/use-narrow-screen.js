import {useSyncExternalStore} from 'react';

const query = typeof window === 'undefined' ? null : window.matchMedia?.('(max-width: 767px)');
const subscribe = listener => {
  query?.addEventListener('change', listener);
  return () => query?.removeEventListener('change', listener);
};
const getSnapshot = () => Boolean(query?.matches);

export const useNarrowScreen = () => useSyncExternalStore(subscribe, getSnapshot, () => false);
