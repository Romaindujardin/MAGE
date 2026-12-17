// Résolution des administrateurs de l'application.
//
// Le rôle est stocké en base (`user_credentials.role = 'admin'` et compte
// actif). Il n'y a plus de variable d'environnement ADMIN_USERS ni de repli
// sur le compte le plus ancien au moment de la requête : seul le rôle en base
// fait foi. Les installations existantes reçoivent le rôle admin lors de la
// migration 004.

import { isAdminUser as isAdminInDb, listAdminUsers } from "../services/accountService.js";

export const resolveAdminUsers = (db) => {
  if (!db) return [];
  return listAdminUsers(db);
};

export const isAdminUser = (db, username) => {
  const clean = String(username || "").trim();
  if (!clean || !db) return false;
  return isAdminInDb(db, clean);
};

export default { resolveAdminUsers, isAdminUser };
