// variables that more than one file changes. An imported name is read-only in the file that imports it, so these
// live on one object instead; each is set up in the file it belongs to.
export const vars = {}
