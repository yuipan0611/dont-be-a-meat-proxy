// Types for the plain-JS web modules that the TypeScript tests import.
declare module '*/src/assets.mjs' {
  // path -> [file, content type, built by esbuild?]
  export const assets: ReadonlyMap<string, readonly unknown[]>;
}
