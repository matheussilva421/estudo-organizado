import { test } from '@playwright/test';

test.skip('NOT_RUN — 100 synthetic intents, quota recovery, and reload', async () => {
  // T14 harness scaffold: use demo-* Auth/Firestore Emulator endpoints only.
  // Queue 100 synthetic intents, simulate resource-exhausted, reload, then
  // recover and assert one manual wait per click with no app retry storm.
});
