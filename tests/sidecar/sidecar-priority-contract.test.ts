// Contrat de la priorité des sidecars bancaires sur Enable Banking :
// détection des banques, marquage/démarquage des connexions, filtrage des
// connexions synchronisables et remplacement d'une connexion DSP2.
import { describe, expect, it, vi } from "vitest";
import { PROVIDERS } from "../../server/connectors/types.js";
import {
  SIDECAR_BANKS,
  detectBankKey,
  filterSyncableConnections,
  findSidecarConnection,
  isConnectionReplacedBySidecar,
  isSidecarLinked,
  isSidecarProvider,
  markSidecarPriority,
  sidecarBankForProvider,
  sidecarProviderForBank,
  unmarkSidecarPriority,
} from "../../server/services/sidecarPriority.js";

describe("sidecarPriority — tables et détection", () => {
  it("expose les trois banques à sidecar dans une table figée", () => {
    expect(Object.isFrozen(SIDECAR_BANKS)).toBe(true);
    expect(Object.keys(SIDECAR_BANKS).sort()).toEqual([
      "bnp",
      "bourso",
      "fortuneo",
    ]);
    expect(SIDECAR_BANKS.bnp.aliases).toContain("hellobank");
    expect(SIDECAR_BANKS.bourso.connectionLabel).toContain("BoursoBank");
  });

  it("fait la correspondance banque <-> provider", () => {
    expect(sidecarProviderForBank("bnp")).toBe(PROVIDERS.BNP_SIDECAR);
    expect(sidecarProviderForBank("fortuneo")).toBe(
      PROVIDERS.FORTUNEO_SIDECAR,
    );
    expect(sidecarProviderForBank("bourso")).toBe(PROVIDERS.BOURSO_SIDECAR);
    expect(sidecarProviderForBank("inconnue")).toBeNull();
    expect(sidecarBankForProvider(PROVIDERS.BNP_SIDECAR)).toBe("bnp");
    expect(sidecarBankForProvider(PROVIDERS.FORTUNEO_SIDECAR)).toBe("fortuneo");
    expect(sidecarBankForProvider(PROVIDERS.BOURSO_SIDECAR)).toBe("bourso");
    expect(sidecarBankForProvider(PROVIDERS.ENABLE_BANKING)).toBeNull();
    expect(isSidecarProvider(PROVIDERS.BOURSO_SIDECAR)).toBe(true);
    expect(isSidecarProvider(PROVIDERS.ENABLE_BANKING)).toBe(false);
    expect(isSidecarProvider(null)).toBe(false);
  });

  it("détecte la banque par provider, par nom ASPSP puis par libellé", () => {
    expect(detectBankKey(null)).toBeNull();
    expect(detectBankKey("BNP")).toBeNull();
    expect(detectBankKey({ provider: PROVIDERS.FORTUNEO_SIDECAR })).toBe(
      "fortuneo",
    );
    expect(detectBankKey({ aspspName: "BNP Paribas" })).toBe("bnp");
    expect(detectBankKey({ aspspName: "Hello bank!" })).toBe("bnp");
    expect(
      detectBankKey({ metadata: { aspsp: { name: "Boursorama Banque" } } }),
    ).toBe("bourso");
    expect(detectBankKey({ label: "Mon compte Fortuneo" })).toBe("fortuneo");
    expect(detectBankKey({ label: "Bourso" })).toBe("bourso");
  });

  it("respecte la priorité du nom ASPSP sur le libellé utilisateur", () => {
    // Le libellé « BNP » ne doit pas détourner une banque tierce vers le sidecar.
    expect(
      detectBankKey({
        metadata: { aspsp: { name: "Banque Populaire" } },
        label: "BNP",
      }),
    ).toBeNull();
    expect(
      detectBankKey({ aspspName: "Banque Populaire", label: "Hello bank" }),
    ).toBeNull();
    expect(
      detectBankKey({
        metadata: { aspsp: { name: "" } },
        label: "Livret Fortuneo",
      }),
    ).toBe("fortuneo");
  });

  it("ignore les métadonnées non objet et les banques inconnues", () => {
    expect(
      detectBankKey({ metadata: "texte", aspspName: "Banque X" }),
    ).toBeNull();
    expect(detectBankKey({ metadata: null })).toBeNull();
    expect(detectBankKey({ provider: "unknown", label: "Autre banque" })).toBeNull();
  });

  it("détecte le marquage sidecarLinked et retrouve la connexion sidecar", () => {
    expect(isSidecarLinked(null)).toBe(false);
    expect(isSidecarLinked({})).toBe(false);
    expect(isSidecarLinked({ metadata: { sidecarLinked: true } })).toBe(true);
    expect(isSidecarLinked({ metadata: { sidecarLinked: false } })).toBe(false);

    const connections = [
      { id: "eb-1", provider: PROVIDERS.ENABLE_BANKING },
      { id: "bnp-1", provider: PROVIDERS.BNP_SIDECAR },
    ];
    expect(findSidecarConnection(connections, "bnp")).toBe(connections[1]);
    expect(findSidecarConnection(connections, "fortuneo")).toBeNull();
    expect(findSidecarConnection(connections, "inconnue")).toBeNull();
  });
});

describe("sidecarPriority — marquage et démarquage", () => {
  const makeRepository = () => {
    const state = new Map<string, any>();
    const updateConnector = vi.fn((id, _userId, patch) => {
      state.set(id, { ...state.get(id), ...patch });
    });
    const archiveAccountsByConnection = vi.fn(() => 2);
    const repository = {
      listConnectors: vi.fn(() => Array.from(state.values())),
      updateConnector,
      archiveAccountsByConnection,
      _seed: (connections: any[]) => {
        for (const connection of connections) state.set(connection.id, connection);
      },
    };
    return repository;
  };

  // Le module JS infère `sidecarConnectionId` comme `null | undefined` à cause
  // de sa valeur par défaut ; on rétablit localement le type accepté (string).
  const markPriority = (options: {
    repository: ReturnType<typeof makeRepository>;
    userId: string;
    bankKey: string;
    sidecarConnectionId?: string | null;
    archiveAccounts?: boolean;
  }) =>
    markSidecarPriority(
      options as unknown as Parameters<typeof markSidecarPriority>[0],
    );

  it("marque uniquement les connexions Enable Banking de la banque et archive leurs comptes", () => {
    const repository = makeRepository();
    const links = [
      {
        id: "eb-bnp",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "BNP Paribas",
        metadata: { existing: "keep", sidecarLinked: false },
      },
      {
        id: "eb-fortuneo",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "Fortuneo",
      },
      { id: "sidecar-bnp", provider: PROVIDERS.BNP_SIDECAR, label: "BNP" },
      { id: "manual", provider: "manual", label: "BNP Paribas" },
    ];
    repository._seed(links);

    const result = markPriority({
      repository,
      userId: "u1",
      bankKey: "bnp",
      sidecarConnectionId: "sidecar-bnp",
    });
    expect(result).toEqual({ linked: ["eb-bnp"], archivedAccounts: 2 });
    expect(repository.updateConnector).toHaveBeenCalledTimes(1);
    const [id, userId, patch] = repository.updateConnector.mock.calls[0];
    expect(id).toBe("eb-bnp");
    expect(userId).toBe("u1");
    expect(patch.metadata.existing).toBe("keep");
    expect(patch.metadata.sidecarLinked).toBe(true);
    expect(patch.metadata.sidecarProvider).toBe(PROVIDERS.BNP_SIDECAR);
    expect(Number.isNaN(Date.parse(patch.metadata.sidecarLinkedAt))).toBe(false);
    expect(repository.archiveAccountsByConnection).toHaveBeenCalledWith(
      "eb-bnp",
      "u1",
    );
    expect(repository.updateConnector).not.toHaveBeenCalledWith(
      "eb-fortuneo",
      expect.anything(),
      expect.anything(),
    );
  });

  it("ne marque rien pour une banque inconnue et peut ne pas archiver les comptes", () => {
    const repository = makeRepository();
    repository._seed([
      {
        id: "eb-bnp",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "BNP Paribas",
      },
    ]);
    expect(
      markPriority({ repository, userId: "u1", bankKey: "inconnue" }),
    ).toEqual({ linked: [], archivedAccounts: 0 });
    expect(repository.listConnectors).not.toHaveBeenCalled();

    const result = markPriority({
      repository,
      userId: "u1",
      bankKey: "bnp",
      archiveAccounts: false,
    });
    expect(result).toEqual({ linked: ["eb-bnp"], archivedAccounts: 0 });
    expect(repository.archiveAccountsByConnection).not.toHaveBeenCalled();
  });

  it("démarque les connexions liées de la banque en conservant les autres métadonnées", () => {
    const repository = makeRepository();
    repository._seed([
      {
        id: "eb-bnp",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "BNP Paribas",
        metadata: {
          garder: "oui",
          sidecarLinked: true,
          sidecarProvider: PROVIDERS.BNP_SIDECAR,
          sidecarLinkedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      {
        id: "eb-fortuneo",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "Fortuneo",
        metadata: { sidecarLinked: true },
      },
      {
        id: "eb-bnp-non-marque",
        provider: PROVIDERS.ENABLE_BANKING,
        aspspName: "BNP Paribas",
        metadata: { autre: 1 },
      },
    ]);

    expect(
      unmarkSidecarPriority({ repository, userId: "u1", bankKey: "bnp" }),
    ).toBe(1);
    expect(
      unmarkSidecarPriority({ repository, userId: "u1", bankKey: "inconnue" }),
    ).toBe(0);

    const [id, , patch] = repository.updateConnector.mock.calls[0];
    expect(id).toBe("eb-bnp");
    expect(patch.metadata).toEqual({ garder: "oui" });
    expect(patch.metadata).not.toHaveProperty("sidecarLinked");
    expect(patch.metadata).not.toHaveProperty("sidecarProvider");
    expect(patch.metadata).not.toHaveProperty("sidecarLinkedAt");
  });
});

describe("sidecarPriority — filtrage des connexions", () => {
  const sidecarBnp = { id: "bnp", provider: PROVIDERS.BNP_SIDECAR };
  const ebBnp = { id: "eb-bnp", provider: PROVIDERS.ENABLE_BANKING, aspspName: "BNP Paribas" };
  const ebFortuneo = {
    id: "eb-fortuneo",
    provider: PROVIDERS.ENABLE_BANKING,
    aspspName: "Fortuneo",
  };
  const ebAutre = {
    id: "eb-autre",
    provider: PROVIDERS.ENABLE_BANKING,
    aspspName: "Banque Populaire",
  };
  const ebMarquee = {
    id: "eb-marquee",
    provider: PROVIDERS.ENABLE_BANKING,
    aspspName: "Banque X",
    metadata: { sidecarLinked: true },
  };
  const manual = { id: "manual", provider: "manual" };

  it("garde les sidecars et les Enable Banking sans sidecar correspondant", () => {
    const result = filterSyncableConnections([
      sidecarBnp,
      ebBnp,
      ebFortuneo,
      ebAutre,
      ebMarquee,
      manual,
    ]);
    expect(result.map((c: { id: string }) => c.id)).toEqual([
      "bnp",
      "eb-fortuneo",
      "eb-autre",
    ]);
  });

  it("garde une connexion EB si aucun sidecar de sa banque n'est présent", () => {
    expect(
      filterSyncableConnections([ebBnp]).map((c: { id: string }) => c.id),
    ).toEqual([
      "eb-bnp",
    ]);
    expect(filterSyncableConnections([])).toEqual([]);
  });

  it("identifie si une connexion EB est remplacée par un sidecar actif", () => {
    const connections = [sidecarBnp, ebBnp, ebAutre, ebMarquee];
    expect(isConnectionReplacedBySidecar(ebBnp, connections)).toBe(true);
    expect(isConnectionReplacedBySidecar(ebAutre, connections)).toBe(false);
    expect(isConnectionReplacedBySidecar(ebMarquee, [])).toBe(true);
    expect(isConnectionReplacedBySidecar(ebBnp, [])).toBe(false);
    expect(isConnectionReplacedBySidecar(sidecarBnp, connections)).toBe(false);
    expect(isConnectionReplacedBySidecar(null, connections)).toBe(false);
  });
});
