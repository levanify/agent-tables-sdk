/**
 * Whether other sites may show this page inside their own. Only pages that need no session and never show
 * anything of whoever is signed in, or a site could trick people into pressing something of theirs.
 */
export const mayBeFramed = (path: string): boolean => /^\/form\/[^/]+\/[^/]+$/.test(path)
