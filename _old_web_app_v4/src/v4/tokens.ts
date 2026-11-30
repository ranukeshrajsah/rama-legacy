// V4 design tokens — typed mirror of
// docs/v4/packages/master_v4/03_PRODUCT_AND_UX/design-tokens.json ("Rama Warm
// Minimal"). The live values are exposed as CSS custom properties --v4-* in
// src/styles/v4.css (light + dark variants); this module is the programmatic
// reference for components that need tokens in JS (e.g. SVG/chart colors).
// Keep values in sync with design-tokens.json.

export const V4_TOKENS = {
  color: {
    canvas: "#f6f2ea",
    surface: "#fbf8f2",
    surfaceRaised: "#ffffff",
    surfaceSunken: "#efe9de",
    border: "#e0d8ca",
    borderStrong: "#cbbfad",
    text: "#221d16",
    textSecondary: "#6d6458",
    accent: "#a4462b",
    accentHover: "#87371f",
    accentSoft: "#f3dfd4",
    success: "#3f6d3a",
    warning: "#8a5a12",
    danger: "#a3302a",
  },
  radius: { small: 8, medium: 10, large: 16 },
  spacing: {
    unit: 4,
    pageDesktop: 32,
    card: 24,
    section: 24,
    compact: 12,
  },
  typography: {
    display: "Source Serif 4",
    ui: "Geist",
    mono: "Geist Mono",
    bodyPx: 15,
    smallPx: 13,
  },
  motion: { durationFastMs: 120, durationNormalMs: 180, reducedMotion: "respect-system" as const },
} as const;

export type V4Tokens = typeof V4_TOKENS;

// CSS custom-property names exported by src/styles/v4.css.
export const V4_VARS = {
  bg: "--v4-bg",
  surface: "--v4-surface",
  surfaceRaised: "--v4-surface-raised",
  surfaceSunken: "--v4-surface-sunken",
  border: "--v4-border",
  borderStrong: "--v4-border-strong",
  text: "--v4-text",
  textMuted: "--v4-text-muted",
  accent: "--v4-accent",
  accentHover: "--v4-accent-hover",
  accentSoft: "--v4-accent-soft",
  accentInk: "--v4-accent-ink",
  fontDisplay: "--v4-font-display",
  fontUi: "--v4-font-ui",
  fontMono: "--v4-font-mono",
  radiusSm: "--v4-radius-sm",
  radiusMd: "--v4-radius-md",
  radiusLg: "--v4-radius-lg",
  durationFast: "--v4-duration-fast",
  durationNormal: "--v4-duration-normal",
} as const;
