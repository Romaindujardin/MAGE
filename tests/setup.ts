// Exécuté avant chaque fichier de test node (serveur/API/utils) : isole le
// stockage simulé entre chaque test. Les tests frontend ont leur propre
// configuration (vitest.frontend.config.ts) et leur propre setup jsdom.
import "./shims";
import { beforeEach } from "vitest";
import { resetAppStorage } from "./shims";

beforeEach(() => {
  resetAppStorage();
});
