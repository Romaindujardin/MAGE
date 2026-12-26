// Résolution de l'espace de stockage Budget & Stratégie d'un profil.
// Un profil membre d'un foyer explicite travaille dans l'espace `hh_<id>`,
// sinon dans son espace personnel. Même règle que DatabaseManager.

export const tableExists = (db, table) => {
  try {
    return Boolean(
      db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
        )
        .get(table),
    );
  } catch {
    return false;
  }
};

export const getBudgetHouseholdMembership = (db, username) => {
  if (!username || !tableExists(db, "budget_household_members")) return null;
  try {
    return (
      db
        .prepare(
          `SELECT m.household_id, m.username, m.role, m.slot_id,
                  h.name, h.mode, h.created_by
             FROM budget_household_members m
             JOIN budget_households h ON h.id = m.household_id
            WHERE m.username = ?`,
        )
        .get(String(username)) || null
    );
  } catch {
    return null;
  }
};

export const resolveBudgetScopeId = (db, username) => {
  const clean = String(username || "").trim();
  const membership = getBudgetHouseholdMembership(db, clean);
  if (membership) return `hh_${membership.household_id}`;
  return clean;
};

export const listBudgetHouseholdMembers = (db, householdId) => {
  if (!householdId || !tableExists(db, "budget_household_members")) return [];
  try {
    return db
      .prepare(
        `SELECT m.username, m.role, m.slot_id, m.joined_at,
                u.display_name
           FROM budget_household_members m
           LEFT JOIN user_credentials u ON u.username = m.username
          WHERE m.household_id = ?
          ORDER BY CAST(SUBSTR(m.slot_id, 7) AS INTEGER) ASC, m.joined_at ASC`,
      )
      .all(String(householdId));
  } catch {
    try {
      return db
        .prepare(
          `SELECT username, role, slot_id, joined_at, NULL AS display_name
             FROM budget_household_members
            WHERE household_id = ?
            ORDER BY joined_at ASC`,
        )
        .all(String(householdId));
    } catch {
      return [];
    }
  }
};

export default {
  tableExists,
  getBudgetHouseholdMembership,
  resolveBudgetScopeId,
  listBudgetHouseholdMembers,
};
