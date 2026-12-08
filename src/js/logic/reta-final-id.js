import { sha256Utf8 } from '../sync/v1-next/sha256.js';

/** Stable ID for a calendar event derived from one Reta Final plan block. */
export function deriveRetaFinalEventId({ planId, blockId } = {}) {
  if (typeof planId !== 'string' || !planId.trim() ||
    typeof blockId !== 'string' || !blockId.trim()) {
    throw new TypeError('A planId and blockId are required to derive a Reta Final event ID.');
  }
  return `autorf_${sha256Utf8(JSON.stringify([planId, blockId]))}`;
}
