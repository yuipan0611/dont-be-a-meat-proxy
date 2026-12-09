// Where the app is and how it moves. The real site uses the address bar; the preview build
// (ui/preview.tsx) swaps this for an in-page router, because an artifact page cannot change its path.
export interface Nav {
  here: () => { pathname: string; search: string };
  go: (href: string, replace?: boolean) => void;
}

let nav: Nav = {
  here: () => ({ pathname: location.pathname, search: location.search }),
  go: (href, replace) => { if (replace) location.replace(href); else location.href = href; },
};

export const setNav = (n: Nav) => { nav = n; };
export const here = () => nav.here();
export const go = (href: string, replace = false) => nav.go(href, replace);
