import { recipePin } from "@t3lab/protocol";

/** A tool's pin in a recipe: the SHA-256 of its input schema, keys sorted (recipePin in the protocol). */
export function schemaPin(inputSchema: unknown): string {
  return recipePin(inputSchema);
}
