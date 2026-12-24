/**
 * Whether other sites may show this page inside their own. Only pages that need no session and never show
 * anything of whoever is signed in, or a site could trick people into pressing something of theirs. A form and
 * a shared view are such pages, and what they show at these paths is nothing else.
 */
export const mayBeFramed = (path: string): boolean => /^\/(form\/[^/]+\/[^/]+|embed\/?)$/.test(path)
