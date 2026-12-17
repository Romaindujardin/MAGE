import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    include: ["tests/frontend/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/frontend/setup.ts"],
    globals: true,
    threads: true,
    testTimeout: 20000,
    hookTimeout: 20000,
    coverage: {
      provider: "v8",
      // Inclut aussi les fichiers non importés par les tests pour que le
      // rapport reflète tout le frontend, y compris les gros onglets patrimoine.
      all: true,
      include: [
        "src/components/**/*.{ts,tsx}",
        "src/contexts/**/*.{ts,tsx}",
        "src/pages/**/*.{ts,tsx}",
        "src/services/**/*.{ts,tsx}",
        "src/utils/**/*.{ts,tsx}",
      ],
      exclude: ["src/utils/database/**", "src/**/*.d.ts"],
      reportsDirectory: "coverage/frontend",
      reporter: ["text-summary", "text", "html"],
      // Seuils progressifs vérifiés en CI (couverture mesurée : ~83 % lignes,
      // ~78 % branches, ~75 % fonctions sur ce périmètre).
      lines: 80,
      statements: 80,
      branches: 75,
      functions: 70,
    },
  },
});
