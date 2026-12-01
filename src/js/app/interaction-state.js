function documentRefOrDefault(documentRef) {
  return documentRef || globalThis.document;
}

function activeElement(documentRef) {
  const current = documentRefOrDefault(documentRef);
  const active = current?.activeElement;
  return active && active !== current.body ? active : null;
}

export function hasOpenModal(documentRef) {
  try {
    return Boolean(documentRefOrDefault(documentRef)?.querySelector?.('.modal-overlay.open'));
  } catch {
    return false;
  }
}

export function hasEditableFocus(documentRef) {
  try {
    const active = activeElement(documentRef);
    if (!active) return false;
    const tag = String(active.tagName || '').toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
      active.isContentEditable === true;
  } catch {
    return false;
  }
}

export function hasOpenModalOrEditableFocus(documentRef) {
  return hasOpenModal(documentRef) || hasEditableFocus(documentRef);
}

export function hasOpenModalOrFocusedViewElement(documentRef) {
  if (hasOpenModal(documentRef)) return true;
  try {
    return Boolean(activeElement(documentRef)?.closest?.('#main-content'));
  } catch {
    return false;
  }
}
