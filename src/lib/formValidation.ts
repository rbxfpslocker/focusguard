// Synchronizes aria-invalid and fallback interaction classes with native :user-invalid
// so screen readers receive errors only after user interaction (Modern Web Guidance).

export function initFormValidationSync() {
  if (typeof document === 'undefined') return;
  const supportsUserInvalid = typeof CSS !== 'undefined' && CSS.supports('selector(:user-invalid)');
  const interacted = new WeakSet<Element>();

  const syncControl = (el: EventTarget | null) => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) {
      return;
    }
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : interacted.has(el) && !el.validity.valid;

    el.setAttribute('aria-invalid', invalid ? 'true' : 'false');
    if (!supportsUserInvalid) {
      el.classList.toggle('user-invalid-fallback', invalid);
    }
  };

  document.addEventListener(
    'blur',
    (e) => {
      if (e.target instanceof Element) interacted.add(e.target);
      syncControl(e.target);
    },
    true
  );

  document.addEventListener('input', (e) => {
    if (e.target instanceof Element && (interacted.has(e.target) || e.target.getAttribute('aria-invalid') === 'true')) {
      syncControl(e.target);
    }
  });

  document.addEventListener(
    'invalid',
    (e) => {
      if (e.target instanceof Element) interacted.add(e.target);
      syncControl(e.target);
    },
    true
  );
}
