/**
 * Whether other sites may show the page at this path inside their own. The pages for that need no account and show
 * no controls that change anything of the person who looks, so nobody can be tricked into pressing one. Every
 * other page stays out of frames.
 */
export const mayBeFramed = (path: string): boolean => path === '/embed' || path.startsWith('/embed/')
