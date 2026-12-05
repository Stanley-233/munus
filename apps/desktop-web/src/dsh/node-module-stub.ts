/** Browser stub for `node:module`; browser boot uses the preloaded module loader instead of Node filesystem resolution. */
export const createRequire = (): never => {
  throw new Error('node:module is not available in the browser')
}

export type LoadHookContext = never
