/**
 * Prints an HTML report via a hidden, sandboxed iframe so the main dark-mode
 * studio shell is never printed and the report window has no `window.opener`.
 */
export function printHtmlReport(html: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;

  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-modals allow-same-origin');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  let cleaned = false;
  let safetyTimer: number | undefined;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (safetyTimer !== undefined) {
      window.clearTimeout(safetyTimer);
      safetyTimer = undefined;
    }
    iframe.onload = null;
    iframe.onerror = null;
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  safetyTimer = window.setTimeout(cleanup, 60_000);

  iframe.onerror = cleanup;
  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) {
      cleanup();
      return;
    }
    try {
      win.onafterprint = cleanup;
      win.focus();
      win.print();
    } catch {
      cleanup();
    }
  };

  iframe.srcdoc = html;
  document.body.appendChild(iframe);
  return true;
}
