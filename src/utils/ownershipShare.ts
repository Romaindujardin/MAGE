export interface OwnershipShareLike {
  ownerName: string;
  sharePercent: number;
}

/**
 * Part d'un profil dans un compte, avec la même règle que `perOwner` côté
 * serveur : sans répartition explicite le compte appartient à son
 * propriétaire ; le reliquat non attribué lui revient aussi.
 */
export const ownerShareRatio = (
  shares: OwnershipShareLike[] | null | undefined,
  owner: string,
  accountOwner: string,
): number => {
  if (!shares || shares.length === 0) {
    return accountOwner === owner ? 1 : 0;
  }
  const mine = shares
    .filter((share) => share.ownerName === owner)
    .reduce((sum, share) => sum + (Number(share.sharePercent) || 0), 0);
  const allocated = shares.reduce(
    (sum, share) => sum + (Number(share.sharePercent) || 0),
    0,
  );
  const leftover = Math.max(0, 100 - allocated);
  const ratio = (mine + (accountOwner === owner ? leftover : 0)) / 100;
  return Math.min(1, Math.max(0, ratio));
};

/**
 * Part d'un profil dans le compte lié à un bien ou à un prêt. Sans compte
 * fourni, le propriétaire direct compte pour 100 % et un lecteur pour 0 %,
 * ce qui reste cohérent avec le statut lecture seule.
 */
export const linkedAccountShare = (
  accountId: string | null | undefined,
  accountShares: Record<string, number> | null | undefined,
  isOwner: boolean,
): number => {
  const fallback = isOwner ? 1 : 0;
  if (accountId == null) return fallback;
  const share = accountShares?.[accountId];
  if (share == null || !Number.isFinite(share)) return fallback;
  return Math.min(1, Math.max(0, share));
};

/** Seul le propriétaire direct d'un bien ou d'un prêt peut le modifier (SEC-01). */
export const isDirectOwner = (
  ownerId: string | null | undefined,
  userId: string,
): boolean => !ownerId || ownerId === userId;
