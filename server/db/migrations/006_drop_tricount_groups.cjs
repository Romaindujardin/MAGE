// 006 — Suppression de la page Tricount par groupe.
// Retire les tables et les données multi-membres ; le partage de comptes
// (account_shares) et le budget historique restent intacts.
module.exports = {
  version: 6,
  name: "drop_tricount_groups",
  up(db) {
    db.exec(`
      DROP TABLE IF EXISTS tricount_group_expenses;
      DROP TABLE IF EXISTS tricount_group_incomes;
      DROP TABLE IF EXISTS tricount_group_invitations;
      DROP TABLE IF EXISTS tricount_group_members;
      DROP TABLE IF EXISTS tricount_groups;
      DROP TABLE IF EXISTS tricount_legacy_migrations;
    `);
  },
};
