// 010 — Jeton de révision par espace Budget. Il change à chaque restauration
// de sauvegarde pour que les autres appareils et les autres membres du foyer
// remplacent leur cache local au lieu de renvoyer d'anciennes données.
module.exports = {
  version: 10,
  name: "budget_scope_revisions",
  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS budget_scope_revisions (
        scope_id   TEXT PRIMARY KEY,
        revision   TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
