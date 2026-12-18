import { Wallet, BankCsvUpload, BankCsvUploadMeta } from "../types";
import databaseService from "./databaseService";

// Fonction pour valider et migrer un wallet
const validateAndMigrateWallet = (wallet: any): Wallet => {
  // Si le wallet n'a pas la propriété blockchains ou si ce n'est pas un tableau
  if (!wallet.blockchains || !Array.isArray(wallet.blockchains)) {
    // Déterminer les blockchains basées sur le walletType
    let defaultBlockchains: string[] = [];

    switch (wallet.walletType) {
      case "binance":
        defaultBlockchains = ["binance"];
        break;
      case "metamask":
      case "phantom":
      case "coinbase":
      case "trust":
      case "exodus":
      case "ledger":
      case "trezor":
        // Pour les wallets génériques, on peut scanner plusieurs blockchains
        defaultBlockchains = ["ethereum", "polygon", "bsc"];
        break;
      default:
        defaultBlockchains = ["ethereum"];
        break;
    }

    return {
      ...wallet,
      blockchains: defaultBlockchains,
      assets: wallet.assets || [],
      nfts: wallet.nfts || [],
      totalValue: wallet.totalValue || 0,
      lastUpdated: wallet.lastUpdated || new Date().toISOString(),
      addedAt: wallet.addedAt || new Date().toISOString(),
    };
  }

  // S'assurer que la propriété nfts existe
  if (!wallet.nfts) {
    return {
      ...wallet,
      nfts: [],
    } as Wallet;
  }

  return wallet as Wallet;
};

// ===== GESTION DES WALLETS =====

export const getStoredWallets = async (
  userId: string = "Romain"
): Promise<Wallet[]> => {
  try {
    const wallets = await databaseService.getStoredWallets(userId);
    return wallets.map(validateAndMigrateWallet);
  } catch (error) {
    console.error("❌ Erreur lors du chargement des wallets:", error);
    return [];
  }
};

export const addWallet = async (
  wallet: Wallet,
  userId: string = "Romain"
): Promise<void> => {
  try {
    await databaseService.addWallet(wallet, userId);
    window.dispatchEvent(new CustomEvent("walletsUpdated"));
  } catch (error) {
    console.error("❌ Erreur lors de l'ajout du wallet:", error);
  }
};

export const updateWallet = async (
  updatedWallet: Wallet,
  userId: string = "Romain"
): Promise<void> => {
  try {
    await databaseService.updateWallet(updatedWallet, userId);
    window.dispatchEvent(new CustomEvent("walletsUpdated"));
  } catch (error) {
    console.error("❌ Erreur lors de la mise à jour du wallet:", error);
  }
};

export const updateWalletAssetVisibility = async (
  walletId: string,
  assetIndex: number,
  isHidden: boolean,
  userId: string = "Romain"
): Promise<void> => {
  try {
    await databaseService.updateWalletAssetVisibility(
      walletId,
      assetIndex,
      isHidden,
      userId
    );
    window.dispatchEvent(new CustomEvent("walletsUpdated"));
  } catch (error) {
    console.error("❌ Erreur lors de la mise à jour de la visibilité:", error);
  }
};

export const updateWalletNFTVisibility = async (
  walletId: string,
  nftIndex: number,
  isHidden: boolean,
  userId: string = "Romain"
): Promise<void> => {
  try {
    await databaseService.updateWalletNFTVisibility(
      walletId,
      nftIndex,
      isHidden,
      userId
    );
    window.dispatchEvent(new CustomEvent("walletsUpdated"));
  } catch (error) {
    console.error(
      "❌ Erreur lors de la mise à jour de la visibilité du NFT:",
      error
    );
  }
};

export const deleteWallet = async (
  id: string,
  userId: string = "Romain"
): Promise<void> => {
  try {
    await databaseService.deleteWallet(id, userId);
    window.dispatchEvent(new CustomEvent("walletsUpdated"));
  } catch (error) {
    console.error("❌ Erreur lors de la suppression du wallet:", error);
  }
};

// ===== SUPPRESSION D'UTILISATEUR =====

export const deleteUserData = async (
  userId: string,
  password: string,
): Promise<void> => {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("Mot de passe requis pour supprimer le profil.");
  }
  const ok = await databaseService.deleteUserProfile(userId, password);
  if (!ok) {
    throw new Error(
      "Suppression refusée : mot de passe incorrect ou session invalide.",
    );
  }

  // Nettoyage des miroirs locaux. Les sauvegardes serveur accessibles sont
  // purgées de ce profil par l'API de suppression ; les copies externes
  // restent soumises à la rétention documentée.
  const keys = [
    `user_settings_${userId}`,
    `wealth_history_${userId}`,
    `ai_context_selection_${userId}`,
    `ai_advisor_conversation_${userId}`,
    `savings_strategy_${userId}`,
    `tricount_${userId}`,
    `savings_monthly_${userId}`,
    `savings_goals_${userId}`,
    `mage_tricount_expenses_${userId}`,
    `mage_tricount_incomes_${userId}`,
    `mage_tricount_monthly_configs_${userId}`,
    `mage_monthly_savings_strategies_${userId}`,
  ];
  try {
    const cachedState = localStorage.getItem(`mage_budget_household_state_${userId}`);
    const householdId = cachedState
      ? JSON.parse(cachedState)?.household?.id
      : null;
    if (householdId) {
      const cleanId = String(householdId).replace(/[^A-Za-z0-9_-]/g, "");
      const scopedPrefixes = [
        "savings_strategy_",
        "savings_monthly_",
        "savings_goals_",
        "mage_monthly_savings_strategies_",
        "mage_savings_strategy_dirty_",
        "mage_savings_monthly_dirty_",
        "mage_tricount_expenses_",
        "mage_tricount_incomes_",
        "mage_tricount_monthly_configs_",
        "mage_tricount_tombstones_",
      ];
      if (cleanId) {
        for (const prefix of scopedPrefixes) {
          keys.push(`${prefix}household_${cleanId}`);
        }
      }
    }
    keys.push(`mage_budget_household_state_${userId}`);
  } catch {}
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {}
  }
  window.dispatchEvent(new CustomEvent("walletsUpdated"));
  window.dispatchEvent(
    new CustomEvent("userSettingsUpdated", { detail: { username: userId } }),
  );
};

// ===== BANQUE / IMPORT CSV =====

export const getStoredBankCsvUploads = async (
  userId: string = "Romain",
  section?: string
): Promise<BankCsvUploadMeta[]> => {
  try {
    return await databaseService.getBankCsvUploads(userId, section);
  } catch (error) {
    console.error("❌ Erreur lors du chargement des CSV bancaires:", error);
    return [];
  }
};

export const getBankCsvUploadById = async (
  id: string,
  userId: string = "Romain"
): Promise<BankCsvUpload | null> => {
  try {
    return await databaseService.getBankCsvUploadById(id, userId);
  } catch (error) {
    console.error("❌ Erreur lors du chargement du CSV bancaire:", error);
    return null;
  }
};

export const createBankCsvUpload = async (
  params: {
    filename: string;
    sourceLabel?: string;
    content: string;
    sizeBytes?: number;
    section?: string;
  },
  userId: string = "Romain"
): Promise<string | null> => {
  try {
    return await databaseService.createBankCsvUpload({
      user_id: userId,
      section: params.section,
      source_label: params.sourceLabel || params.filename,
      filename: params.filename,
      content: params.content,
      size_bytes: params.sizeBytes,
    });
  } catch (error) {
    console.error("❌ Erreur lors de la création du CSV bancaire:", error);
    return null;
  }
};

export const deleteBankCsvUpload = async (
  id: string,
  userId: string = "Romain"
): Promise<boolean> => {
  try {
    return await databaseService.deleteBankCsvUpload(id, userId);
  } catch (error) {
    console.error("❌ Erreur lors de la suppression du CSV bancaire:", error);
    return false;
  }
};

export const updateBankCsvUpload = async (
  id: string,
  updates: { filename?: string; content?: string; sizeBytes?: number },
  userId: string = "Romain"
): Promise<boolean> => {
  try {
    return await databaseService.updateBankCsvUpload(id, userId, {
      filename: updates.filename,
      content: updates.content,
      size_bytes: updates.sizeBytes,
    });
  } catch (error) {
    console.error("❌ Erreur lors de la mise à jour du CSV bancaire:", error);
    return false;
  }
};
