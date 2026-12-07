import { expect, test } from '@playwright/test';

test('simple projection isolates two synthetic device contexts', async ({ page }) => {
  await page.goto('/index.html');
  const result = await page.evaluate(async () => {
    const { applyDelta, createProjection, getCompleteness } =
      await import('/js/sync/simple/projection.js?v=8.37');
    const expectedKinds = ['eventos', 'editais'];
    const firstDevice = createProjection({
      scope: { uid: 'synthetic-user-a', generation: 'synthetic-generation' },
      expectedKinds,
    });
    const secondDevice = createProjection({
      scope: { uid: 'synthetic-user-b', generation: 'synthetic-generation' },
      expectedKinds,
    });
    const event = {
      uid: 'synthetic-user-a',
      generation: 'synthetic-generation',
      kind: 'eventos',
      changes: [{ type: 'added', id: 'private-event', data: { id: 'private-event' } }],
      metadata: { fromCache: false, hasPendingWrites: false },
    };
    const firstUpdate = applyDelta(firstDevice, event);
    const duplicate = applyDelta(firstUpdate.projection, event);
    const secondKind = applyDelta(firstUpdate.projection, {
      uid: 'synthetic-user-a',
      generation: 'synthetic-generation',
      kind: 'editais',
      changes: [],
      metadata: { fromCache: false, hasPendingWrites: false },
    });
    return {
      firstData: secondKind.projection.data.eventos,
      secondData: secondDevice.data.eventos,
      duplicateChangedKinds: duplicate.changedKinds,
      firstComplete: getCompleteness(secondKind.projection).complete,
      secondComplete: getCompleteness(secondDevice).complete,
    };
  });

  expect(result.firstData).toEqual({ 'private-event': { id: 'private-event' } });
  expect(result.secondData).toEqual({});
  expect(result.duplicateChangedKinds).toEqual([]);
  expect(result.firstComplete).toBe(true);
  expect(result.secondComplete).toBe(false);
});
