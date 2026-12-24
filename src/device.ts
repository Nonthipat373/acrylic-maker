/**
 * Phones and tablets close a page that takes too much memory, without an error the page could catch.
 * iPads and phones asked for the "desktop site" call themselves a Mac, but no Mac has a touch screen.
 */
export const handheld = matchMedia('(pointer: coarse)').matches
  || navigator.maxTouchPoints > 1 && /Android|iPhone|iPad|Macintosh/.test(navigator.userAgent);

/** Remembers a cut in progress, because a page the phone closes gets no chance to say so. Leaving normally clears it. */
const KEY = 'cutting';
const store = (work: (s: Storage) => unknown) => { try { return work(sessionStorage); } catch { return null; } };   // storage can be switched off
const forget = () => store(s => s.removeItem(KEY));
let running = 0;   // a new picture can start its cut before the last one is done
export const cutting = {
  begin: () => { running++; store(s => s.setItem(KEY, '1')); },
  end: () => { if (!--running) forget(); },
  wasClosed: !!store(s => s.getItem(KEY)),
};
addEventListener('pagehide', forget);
