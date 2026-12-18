/** Makes jsdom's page hidden or visible, as switching tabs or minimising does. Test code only. */
let state: DocumentVisibilityState = 'visible';
let installed = false;

export const setVisibility = (next: DocumentVisibilityState) => {
  if (!installed) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    installed = true;
  }
  state = next;
  document.dispatchEvent(new Event('visibilitychange'));
};
