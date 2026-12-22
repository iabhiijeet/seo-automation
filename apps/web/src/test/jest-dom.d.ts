import "vitest";

declare module "vitest" {
  interface Assertion<_T = any> {
    toBeInTheDocument(): void;
  }
}
