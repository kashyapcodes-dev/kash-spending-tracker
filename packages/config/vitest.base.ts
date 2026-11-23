/** Shared Vitest options. Each package spreads this into its own `defineConfig`. */
export const baseTestConfig: { environment: "node"; include: string[] } = {
  environment: "node",
  include: ["src/**/*.test.ts"],
};
