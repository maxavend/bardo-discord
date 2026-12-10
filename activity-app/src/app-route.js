export function parseRoute(hash = location.hash) {
  let raw;
  try { raw = decodeURIComponent(hash.replace(/^#/, '')); }
  catch { return {type: 'home', key: 'home'}; }
  if (!raw || raw === 'home') return {type: 'home', key: 'home'};
  if (raw === 'planner' || raw.startsWith('planner-')) {
    const tab = raw.replace(/^planner-?/, '') || 'home';
    return {type: 'planner', tab: tab === 'planner' ? 'home' : tab, key: raw};
  }
  if (raw === 'voice') return {type: 'voice', key: 'voice'};
  if (raw === 'kanban') return {type: 'kanban', cardId: null, key: 'kanban'};
  if (raw.startsWith('kanban-card:')) return {type: 'kanban', cardId: raw.slice('kanban-card:'.length) || null, key: raw};
  if (raw === 'docs' || raw === 'library') return {type: 'library', space: 'channel', key: 'library'};
  if (raw === 'docs-personal') return {type: 'library', space: 'personal', key: 'docs-personal'};
  if (raw === 'new') return {type: 'new', key: 'new'};
  if (raw.startsWith('edit-')) return {type: 'edit', id: raw.slice(5), key: raw};
  if (raw.startsWith('doc-')) return {type: 'doc', id: raw.slice(4), key: raw};
  return {type: 'home', key: 'home'};
}
