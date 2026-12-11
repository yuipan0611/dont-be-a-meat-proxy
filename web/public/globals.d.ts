// Browser APIs that the page scripts feature-detect but lib.dom does not describe yet.
interface Document {
  /** WebMCP (experimental): only browsers that let a page offer tools to an AI agent have it. */
  modelContext?: unknown;
}
