import test from 'node:test';
import assert from 'node:assert/strict';
import {discardDraft, draftKey, draftsFor, localInsertions, readDraft, restoreDraft, startEdit} from '../activity-app/src/private-drafts.js';

test('el borrador conserva inserciones por cuenta sin copiar el original al revocar acceso', () => {
  const key = draftKey('u1', 's1', 'd1');
  const base = {title: 'Presupuesto', markdown: 'datos privados', updatedAt: '1'};
  const session = startEdit(key, base);
  session.change('markdown', 'Hola datos privados');
  session.change('markdown', 'Hola datos privados 🙂');
  session.change('title', 'Presupuesto dos');
  const draft = readDraft(key);
  assert.deepEqual(draftsFor('u2'), []);
  assert.equal(draftsFor('u1')[0].id, 'd1');
  assert.equal(localInsertions(draft), ' dos\nHola \n 🙂');
  assert.equal(restoreDraft(draft, {...base, updatedAt: '2'}), null);
  const restored = startEdit(key, base);
  assert.deepEqual(restored.initial, {title: 'Presupuesto dos', markdown: 'Hola datos privados 🙂'});
  restored.change('markdown', 'Hola privados 🙂');
  assert.equal(restoreDraft(readDraft(key), base).markdown, 'Hola privados 🙂');
  discardDraft(key);
  assert.equal(readDraft(key), null);
});
