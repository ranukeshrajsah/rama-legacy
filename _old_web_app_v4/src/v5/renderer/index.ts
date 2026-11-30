// V5 WP-07 — structured renderer public surface.
export { markdownToBlocks, isCitationId } from "./blocks";
export { tokenizeInline, safeHref, type InlineToken } from "./inline";
export type { V5Block, V5HeadingLevel } from "./types";
export { V5Answer, V5AwareAnswer } from "./render";
export {
  useV5Flag,
  useV5StructuredRenderer,
  V5_STRUCTURED_RENDERER_FLAG,
} from "./flags";
