// packages/widget/src/types.ts also declares the widget options, which mention HTMLElement.
// The Worker has no DOM, so an empty declaration is enough to type-check the shared API types.
interface HTMLElement {}
