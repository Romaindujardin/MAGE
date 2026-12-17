// Contrat de la réconciliation des comptes sidecar : seuls les comptes d'un
// export complet et réussi absents de la liste observée sont archivés.
import { describe, expect, it, vi } from "vitest";
import { archiveMissingSidecarAccounts } from "../../server/services/sidecarReconciliation.js";

const makeRepository = (accounts: any[]) => {
  const updateAccount = vi.fn();
  return {
    updateAccount,
    listAccounts: vi.fn(() => accounts),
  };
};

describe("archiveMissingSidecarAccounts", () => {
  // Le module JS infère `connectionId` comme `null` et exige `seenExternalIds`
  // alors que le contrat accepte une string et une liste absente/tableau.
  type ArchiveOptions = {
    repository: ReturnType<typeof makeRepository>;
    userId: string;
    provider: string;
    connectionId?: string | null;
    seenExternalIds?: Set<string> | string[];
  };
  const archiveMissing = (options: ArchiveOptions) =>
    archiveMissingSidecarAccounts(
      options as unknown as Parameters<typeof archiveMissingSidecarAccounts>[0],
    );

  const accounts = [
    {
      id: "bnp-1",
      provider: "bnp-sidecar",
      connectionId: "conn-bnp",
      externalId: "ext-1",
      isArchived: false,
    },
    {
      id: "bnp-2",
      provider: "bnp-sidecar",
      connectionId: "conn-bnp",
      externalId: "ext-2",
      isArchived: false,
    },
    {
      id: "bnp-deja",
      provider: "bnp-sidecar",
      connectionId: "conn-bnp",
      externalId: "ext-deja",
      isArchived: true,
    },
    {
      id: "bnp-sans-external",
      provider: "bnp-sidecar",
      connectionId: "conn-bnp",
      externalId: null,
      isArchived: false,
    },
    {
      id: "bnp-conn-2",
      provider: "bnp-sidecar",
      connectionId: "conn-2",
      externalId: "ext-3",
      isArchived: false,
    },
    {
      id: "fortuneo-1",
      provider: "fortuneo-sidecar",
      connectionId: "conn-f",
      externalId: "ext-f",
      isArchived: false,
    },
  ];

  it("archive les comptes du provider absents de l'export complet", () => {
    const repository = makeRepository(accounts);
    const archived = archiveMissing({
      repository,
      userId: "u1",
      provider: "bnp-sidecar",
      seenExternalIds: new Set(["ext-1"]),
    });
    expect(archived).toBe(2);
    expect(repository.updateAccount.mock.calls).toEqual([
      ["bnp-2", "u1", { isArchived: true }],
      ["bnp-conn-2", "u1", { isArchived: true }],
    ]);
  });

  it("limite l'archivage à la connexion demandée", () => {
    const repository = makeRepository(accounts);
    const archived = archiveMissing({
      repository,
      userId: "u1",
      provider: "bnp-sidecar",
      connectionId: "conn-bnp",
      seenExternalIds: ["ext-1"],
    });
    expect(archived).toBe(1);
    expect(repository.updateAccount).toHaveBeenCalledTimes(1);
    expect(repository.updateAccount).toHaveBeenCalledWith("bnp-2", "u1", {
      isArchived: true,
    });
  });

  it("accepte une liste de vus (tableau) ou une liste absente", () => {
    const repository = makeRepository(accounts);
    const archived = archiveMissing({
      repository,
      userId: "u1",
      provider: "bnp-sidecar",
      seenExternalIds: ["ext-1", "ext-2"],
    });
    expect(archived).toBe(1);

    const emptyRepository = makeRepository(accounts);
    const archivedAll = archiveMissing({
      repository: emptyRepository,
      userId: "u1",
      provider: "bnp-sidecar",
    });
    expect(archivedAll).toBe(3);
  });

  it("n'archive aucun compte si tous les identifiants sont présents ou déjà archivés", () => {
    const repository = makeRepository(accounts);
    const archived = archiveMissing({
      repository,
      userId: "u1",
      provider: "bnp-sidecar",
      seenExternalIds: new Set(["ext-1", "ext-2", "ext-3", "ext-f"]),
    });
    expect(archived).toBe(0);
    expect(repository.updateAccount).not.toHaveBeenCalled();
  });

  it("ne modifie pas les comptes des autres profils ou providers", () => {
    const repository = makeRepository([
      {
        id: "autre-profil",
        provider: "bnp-sidecar",
        externalId: "ext-x",
        description: "liste déjà filtrée par le dépôt",
      },
    ]);
    const archived = archiveMissing({
      repository,
      userId: "u1",
      provider: "fortuneo-sidecar",
      seenExternalIds: new Set(),
    });
    expect(archived).toBe(0);
    expect(repository.updateAccount).not.toHaveBeenCalled();
  });
});
