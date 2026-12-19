import { expect } from "vitest";

declare module "vitest" {
  interface Assertion<T = any> {
    toBeInTheDocument(): void;
  }
}
