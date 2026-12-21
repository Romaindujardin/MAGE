import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RealEstateTab from "../../../src/components/patrimoine/RealEstateTab";
import type { Property, PropertyValuation } from "../../../src/types/mage";

const apiMocks = vi.hoisted(() => ({
  createProperty: vi.fn(),
  deleteProperty: vi.fn(),
  geocodeProperty: vi.fn(),
  getValuations: vi.fn(),
  updateProperty: vi.fn(),
  valuateProperty: vi.fn(),
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

const makeProperty = (overrides: Partial<Property> = {}): Property => ({
  id: "prop-1",
  userId: "Romain",
  accountId: "acc-1",
  name: "Résidence principale",
  address: "12 rue des Lilas",
  postalCode: "75011",
  city: "Paris",
  country: "France",
  inseeCode: "75111",
  latitude: 48.85,
  longitude: 2.37,
  geocodeScore: 0.95,
  propertyType: "APARTMENT",
  surfaceM2: 60,
  landM2: null,
  rooms: 3,
  bedrooms: 2,
  bathrooms: 1,
  floorNumber: 2,
  floorsTotal: 5,
  hasElevator: true,
  hasGarden: false,
  hasTerrace: true,
  hasBalcony: false,
  garageCount: 1,
  parkingCount: 0,
  constructionYear: 1998,
  energyClass: "C",
  purchasePrice: 300000,
  purchaseDate: "2020-05-01",
  agencyFees: null,
  notaryFees: null,
  worksCost: null,
  rentalIncome: 0,
  valuationMode: "ESTIMATED",
  currentValue: 350000,
  lastValuedAt: "2026-02-01T10:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const makeValuation = (
  overrides: Partial<PropertyValuation> = {},
): PropertyValuation => ({
  id: "val-1",
  propertyId: "prop-1",
  valuedAt: "2026-02-01T10:00:00.000Z",
  estimatedValue: 350000,
  lowValue: 330000,
  highValue: 370000,
  pricePerSqm: 5833,
  provider: "DVF_CEREMA",
  confidence: "HIGH",
  sampleSize: 24,
  sourceYear: 2025,
  detail: {
    adjustments: [
      { code: "GARDEN", factor: 0.05, sqm: null, amount: null },
      { code: "LAND_SURPLUS", factor: null, sqm: 40, amount: null },
      { code: "GARAGE", factor: null, sqm: null, amount: 12000 },
    ],
    reindexed: true,
    reindexRatio: 1.0123,
  },
  ...overrides,
});

const renderTab = (
  properties: Property[] = [makeProperty()],
  overrides: Partial<React.ComponentProps<typeof RealEstateTab>> = {},
) => {
  const onReload = vi.fn().mockResolvedValue(undefined);
  const notify = vi.fn();
  const view = render(
    <RealEstateTab
      userId="Romain"
      properties={properties}
      onReload={onReload}
      notify={notify}
      {...overrides}
    />,
  );
  return { ...view, onReload, notify };
};

const getCard = (name: string): HTMLElement => {
  const heading = screen.getByRole("heading", { name, level: 3 });
  const card = heading.closest(".rounded-xl");
  if (!card) throw new Error(`Carte introuvable pour ${name}`);
  return card as HTMLElement;
};

const openCreateModal = () => {
  fireEvent.click(screen.getAllByRole("button", { name: /Ajouter un bien/i })[0]);
  return screen.getByRole("heading", { name: "Ajouter un bien", level: 2 });
};

const fillRequiredProperty = (name = "Studio Lyon", surface = "32") => {
  fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/Surface habitable/), {
    target: { value: surface },
  });
};

beforeEach(() => {
  Object.values(apiMocks).forEach((mock) => mock.mockReset());
  apiMocks.createProperty.mockResolvedValue({});
  apiMocks.updateProperty.mockResolvedValue(makeProperty());
  apiMocks.deleteProperty.mockResolvedValue({ deleted: true });
  apiMocks.getValuations.mockResolvedValue([]);
  apiMocks.valuateProperty.mockResolvedValue({
    status: "OK",
    valuation: makeValuation({ estimatedValue: 360000, lowValue: 340000, highValue: 380000 }),
  });
  apiMocks.geocodeProperty.mockResolvedValue(
    makeProperty({ inseeCode: "75111", geocodeScore: 0.987 }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("RealEstateTab — synthèse et liste", () => {
  it("affiche les totaux, la carte d'un bien et ses indicateurs", () => {
    renderTab();

    expect(screen.getByRole("heading", { name: "Immobilier" })).toBeInTheDocument();
    const estimated = screen.getByText("Valeur estimée").parentElement!;
    const purchase = screen.getByText("Prix d'achat cumulé").parentElement!;
    const gain = screen.getByText("Plus-value latente").parentElement!;
    expect(estimated).toHaveTextContent(/350/);
    expect(purchase).toHaveTextContent(/300/);
    expect(gain).toHaveTextContent(/\+.*50/);
    expect(screen.getByText("Plus-value latente").nextElementSibling).toHaveClass(
      "text-[#34d399]",
    );

    expect(screen.getByRole("heading", { name: "Résidence principale" })).toBeInTheDocument();
    expect(screen.getByText("Estimation auto")).toBeInTheDocument();
    expect(screen.getByText("75011 Paris")).toBeInTheDocument();
    expect(screen.getByText(/Appartement · 60 m² · 3 pièces/)).toBeInTheDocument();
    expect(screen.getByText("75111")).toBeInTheDocument();
    const card = getCard("Résidence principale");
    expect(within(card).getByText(/\+50/)).toBeInTheDocument();
    expect(within(card).getByText(/\/m²/)).toBeInTheDocument();
    expect(
      screen.queryByText("Totaux pondérés par ma part de propriété."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Ma part ·/)).not.toBeInTheDocument();
    expect(screen.queryByText("Lecture seule")).not.toBeInTheDocument();
  });

  it("additionne plusieurs biens et gère les valeurs manquantes", () => {
    const house = makeProperty({
      id: "prop-2",
      name: "Maison de campagne",
      propertyType: "HOUSE",
      postalCode: null,
      city: null,
      inseeCode: null,
      surfaceM2: null,
      rooms: null,
      valuationMode: "MANUAL",
      currentValue: 200000,
      purchasePrice: 150000,
    });
    const other = makeProperty({
      id: "prop-3",
      name: "Parking",
      propertyType: "OTHER",
      currentValue: null,
      purchasePrice: null,
      valuationMode: "MANUAL",
    });
    renderTab([house, other]);

    expect(screen.getByText("Valeur estimée").parentElement).toHaveTextContent(/200/);
    expect(screen.getByText("Prix d'achat cumulé").parentElement).toHaveTextContent(/150/);
    expect(screen.getByText("Adresse non renseignée")).toBeInTheDocument();
    expect(screen.getByText("non géocodé")).toBeInTheDocument();
    expect(screen.getAllByText("Manuel")).toHaveLength(2);

    const houseCard = getCard("Maison de campagne");
    expect(within(houseCard).getByText("+50 000,00 €", { exact: false })).toBeInTheDocument();
    expect(within(houseCard).getByText(/33,3/)).toBeInTheDocument();
    const otherCard = getCard("Parking");
    expect(within(otherCard).getByText("Plus-value").parentElement).toHaveTextContent("—");
  });

  it("pondère les totaux par la part de propriété du compte (FE-01)", () => {
    renderTab([makeProperty()], { accountShares: { "acc-1": 0.4 } });
    const estimated = screen.getByText("Valeur estimée").parentElement!;
    const purchase = screen.getByText("Prix d'achat cumulé").parentElement!;
    const gain = screen.getByText("Plus-value latente").parentElement!;
    // 350 000 × 40 % = 140 000 ; 300 000 × 40 % = 120 000 ; +20 000.
    expect(estimated).toHaveTextContent(/140\s?000,00\s?€/);
    expect(purchase).toHaveTextContent(/120\s?000,00\s?€/);
    expect(gain).toHaveTextContent(/\+.*20\s?000,00\s?€/);
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    const card = getCard("Résidence principale");
    expect(within(card).getByText(/Ma part · 40\s?%/)).toBeInTheDocument();
    expect(
      within(card).getByText(/ma part : 140\s?000,00\s?€/),
    ).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 120\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : \+20\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).queryByText("Lecture seule")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /Estimer/ })).toBeInTheDocument();
  });

  it("affiche la part et le statut lecture seule d'un bien partagé (FE-01)", () => {
    renderTab([makeProperty()], {
      userId: "Julie",
      accountShares: { "acc-1": 0.4 },
    });

    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    const card = getCard("Résidence principale");
    // Valeur brute du bien conservée, part pondérée affichée à côté.
    expect(within(card).getByText(/350\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/Ma part · 40\s?%/)).toBeInTheDocument();
    expect(
      within(card).getByText(/ma part : 140\s?000,00\s?€/),
    ).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 120\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : \+20\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
    expect(
      within(card).getByText(
        "Bien partagé en lecture seule : seul le propriétaire peut le modifier.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /Détail/ })).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: /Estimer/ }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Valeur manuelle" }),
    ).not.toBeInTheDocument();
    expect(within(card).queryByTitle("Géocoder l'adresse via IGN")).not.toBeInTheDocument();
    expect(card.querySelector(".lucide-pencil")).toBeNull();
    expect(card.querySelector(".lucide-trash2")).toBeNull();
  });

  it("exclut un bien partagé en lecture seule sans part des totaux (FE-01)", () => {
    renderTab([makeProperty()], {
      userId: "Julie",
      accountShares: { "acc-1": 0 },
    });

    expect(screen.getByText("Valeur estimée").parentElement).toHaveTextContent(/0,00\s?€/);
    expect(screen.getByText("Prix d'achat cumulé").parentElement).toHaveTextContent(
      /0,00\s?€/,
    );
    expect(screen.getByText("Plus-value latente").parentElement).toHaveTextContent(/0,00\s?€/);
    const card = getCard("Résidence principale");
    expect(within(card).getByText(/350\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/Ma part · 0\s?%/)).toBeInTheDocument();
    expect(within(card).getAllByText(/ma part : 0,00\s?€/).length).toBeGreaterThanOrEqual(3);
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: /Estimer/ }),
    ).not.toBeInTheDocument();
    expect(card.querySelector(".lucide-trash2")).toBeNull();
  });

  it("compte un bien non détenu pour 0 % si le compte est absent des parts (FE-01)", () => {
    renderTab([makeProperty()], { userId: "Julie" });

    expect(screen.getByText("Valeur estimée").parentElement).toHaveTextContent(/0,00\s?€/);
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    const card = getCard("Résidence principale");
    expect(within(card).getByText(/Ma part · 0\s?%/)).toBeInTheDocument();
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
  });

  it("affiche une moins-value en rouge et la valeur absente sans planter", () => {
    renderTab([
      makeProperty({
        currentValue: 250000,
        purchasePrice: 300000,
      }),
    ]);

    const latent = screen.getByText("Plus-value latente").nextElementSibling;
    expect(latent).toHaveClass("text-[#f87171]");
    expect(latent).toHaveTextContent(/-.*50/);
    expect(within(getCard("Résidence principale")).getByText(/-16,7/)).toBeInTheDocument();
  });

  it("affiche l'état vide et ouvre le formulaire depuis le bouton vide", () => {
    renderTab([]);

    expect(screen.getByText("Aucun bien immobilier")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Immobilier" })).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: /Ajouter un bien/i });
    expect(buttons.length).toBe(2);
    fireEvent.click(buttons[1]);
    expect(
      screen.getByRole("heading", { name: "Ajouter un bien", level: 2 }),
    ).toBeInTheDocument();
  });
});

describe("RealEstateTab — estimation automatique", () => {
  it("lance une estimation auto et notifie la fourchette", async () => {
    const { notify, onReload } = renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(within(card).getByRole("button", { name: /Estimer/ }));

    await waitFor(() =>
      expect(apiMocks.valuateProperty).toHaveBeenCalledWith("prop-1", "Romain", "auto"),
    );
    await waitFor(() => expect(apiMocks.valuateProperty).toHaveBeenCalledTimes(1));
    expect(onReload).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/Estimation : .*360.*fourchette.*340.*380/),
      ),
    );
  });

  it("notifie le succès sans fourchette quand les bornes sont absentes", async () => {
    apiMocks.valuateProperty.mockResolvedValue({
      status: "OK",
      valuation: makeValuation({
        estimatedValue: 310000,
        lowValue: null,
        highValue: null,
      }),
    });
    const { notify } = renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Estimer/ }));

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("success", expect.stringMatching(/Estimation : .*310/)),
    );
    const message = notify.mock.calls[0][1] as string;
    expect(message).not.toContain("fourchette");
  });

  it("signale une estimation sans données comparables", async () => {
    apiMocks.valuateProperty.mockResolvedValue({
      status: "NO_DATA",
      message: "Pas assez de ventes comparables.",
    });
    const { notify, onReload } = renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Estimer/ }));

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Pas assez de ventes comparables."),
    );
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("utilise un message générique si l'estimation échoue sans message", async () => {
    apiMocks.valuateProperty.mockResolvedValue({ status: "NO_DATA" });
    const { notify } = renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Estimer/ }));

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Aucune donnée comparable pour ce bien."),
    );
  });

  it("notifie l'erreur réseau et réactive le bouton", async () => {
    apiMocks.valuateProperty.mockRejectedValue(new Error("DVF indisponible"));
    const { notify } = renderTab();
    const button = within(getCard("Résidence principale")).getByRole("button", {
      name: /Estimer/,
    });
    fireEvent.click(button);

    await waitFor(() => expect(notify).toHaveBeenCalledWith("error", "DVF indisponible"));
    waitFor(() => expect(button).not.toBeDisabled());
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("RealEstateTab — valeur manuelle", () => {
  it("ouvre la modale préremplie et enregistre une valeur avec virgule", async () => {
    const { notify, onReload } = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByRole("button", { name: "Valeur manuelle" }),
    );

    expect(
      screen.getByRole("heading", { name: "Valeur manuelle — Résidence principale" }),
    ).toBeInTheDocument();
    const input = screen.getByLabelText(/Valeur du bien/);
    expect(input).toHaveValue("350000");

    fireEvent.change(input, { target: { value: "420000,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.valuateProperty).toHaveBeenCalledWith(
        "prop-1",
        "Romain",
        "manual",
        420000.5,
      ),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Valeur manuelle enregistrée.");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: /Valeur manuelle —/ }),
      ).not.toBeInTheDocument(),
    );
  });

  it("refuse une valeur invalide ou négative sans appeler l'API", async () => {
    renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByRole("button", { name: "Valeur manuelle" }),
    );
    const input = screen.getByLabelText(/Valeur du bien/);
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(screen.getByText("Saisissez une valeur positive.")).toBeInTheDocument();
    expect(apiMocks.valuateProperty).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(screen.getByText("Saisissez une valeur positive.")).toBeInTheDocument();
    expect(apiMocks.valuateProperty).not.toHaveBeenCalled();
  });

  it("accepte zéro et gère une valeur initiale absente", async () => {
    renderTab([makeProperty({ currentValue: null })]);
    fireEvent.click(
      within(getCard("Résidence principale")).getByRole("button", { name: "Valeur manuelle" }),
    );
    const input = screen.getByLabelText(/Valeur du bien/);
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.valuateProperty).toHaveBeenCalledWith("prop-1", "Romain", "manual", 0),
    );
  });

  it("affiche l'erreur d'enregistrement manuel dans la modale", async () => {
    apiMocks.valuateProperty.mockRejectedValue(new Error("Valeur refusée"));
    const { notify } = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByRole("button", { name: "Valeur manuelle" }),
    );
    fireEvent.change(screen.getByLabelText(/Valeur du bien/), { target: { value: "400000" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(await screen.findByText("Valeur refusée")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Valeur manuelle — Résidence principale" }),
    ).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  it("ferme la modale manuelle avec Annuler", () => {
    renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByRole("button", { name: "Valeur manuelle" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      screen.queryByRole("heading", { name: /Valeur manuelle —/ }),
    ).not.toBeInTheDocument();
    expect(apiMocks.valuateProperty).not.toHaveBeenCalled();
  });
});

describe("RealEstateTab — détail et historique", () => {
  it("charge l'historique, affiche la dernière estimation, les corrections et le tableau", async () => {
    let resolveValuations!: (values: PropertyValuation[]) => void;
    apiMocks.getValuations.mockReturnValue(
      new Promise<PropertyValuation[]>((resolve) => {
        resolveValuations = resolve;
      }),
    );
    renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Détail/ }));

    expect(screen.getByRole("heading", { name: /Détail — Résidence principale/ })).toBeInTheDocument();
    expect(screen.getByText("Chargement…")).toBeInTheDocument();
    expect(apiMocks.getValuations).toHaveBeenCalledWith("prop-1", "Romain");

    const valuations = [
      makeValuation(),
      makeValuation({
        id: "val-2",
        valuedAt: "2025-11-01T10:00:00.000Z",
        estimatedValue: 340000,
        provider: "DVF_CEREMA",
        confidence: "MEDIUM",
      }),
    ];
    await act(async () => {
      resolveValuations(valuations);
    });

    expect(await screen.findByText(/Dernière estimation ·/)).toBeInTheDocument();
    expect(screen.getAllByText("DVF_CEREMA").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Confiance Élevée")).toBeInTheDocument();
    expect(screen.getByText("Corrections appliquées")).toBeInTheDocument();
    expect(screen.getByText(/Jardin/)).toHaveTextContent(/\+5/);
    expect(screen.getByText(/Terrain > 500 m² · 40 m²/)).toBeInTheDocument();
    expect(screen.getByText(/Garage/)).toHaveTextContent(/12/);
    expect(screen.getByText(/Ré-indexation INSEE appliquée/)).toHaveTextContent(/1.0123/);
    expect(screen.getByRole("columnheader", { name: "Date" })).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(3);
    expect(screen.getAllByText(/343|340|350/).length).toBeGreaterThan(0);
  });

  it("affiche l'état vide de l'historique et ferme avec Fermer", async () => {
    apiMocks.getValuations.mockResolvedValue([]);
    renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Détail/ }));

    expect(await screen.findByText("Aucune estimation enregistrée.")).toBeInTheDocument();
    const closeButtons = screen.getAllByRole("button", { name: "Fermer" });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    expect(screen.queryByRole("heading", { name: /Détail —/ })).not.toBeInTheDocument();
  });

  it("gère les corrections absentes et une confiance inconnue", async () => {
    apiMocks.getValuations.mockResolvedValue([
      makeValuation({
        confidence: "INCONNUE",
        sampleSize: null,
        sourceYear: null,
        lowValue: null,
        highValue: null,
        pricePerSqm: null,
        detail: {},
      }),
    ]);
    renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Détail/ }));

    expect(await screen.findByText(/Dernière estimation ·/)).toBeInTheDocument();
    expect(screen.queryByText("Corrections appliquées")).not.toBeInTheDocument();
    expect(screen.queryByText(/Ré-indexation INSEE/)).not.toBeInTheDocument();
    expect(screen.getByText("Confiance —")).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(4);
  });

  it("notifie une erreur de chargement de l'historique", async () => {
    apiMocks.getValuations.mockRejectedValue(new Error("Historique en panne"));
    const { notify } = renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Détail/ }));

    await waitFor(() => expect(notify).toHaveBeenCalledWith("error", "Historique en panne"));
    expect(screen.getByText("Aucune estimation enregistrée.")).toBeInTheDocument();
  });

  it("utilise un message générique si l'erreur d'historique n'est pas une Error", async () => {
    apiMocks.getValuations.mockRejectedValue("boom");
    const { notify } = renderTab();
    fireEvent.click(within(getCard("Résidence principale")).getByRole("button", { name: /Détail/ }));

    await waitFor(() => expect(notify).toHaveBeenCalledWith("error", "Historique indisponible."));
  });
});

describe("RealEstateTab — géocodage", () => {
  it("géocode un bien et notifie le code INSEE avec la confiance", async () => {
    const { notify, onReload } = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByTitle("Géocoder l'adresse via IGN"),
    );

    await waitFor(() =>
      expect(apiMocks.geocodeProperty).toHaveBeenCalledWith("prop-1", "Romain"),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith(
      "success",
      expect.stringMatching(/Adresse géocodée : 75111 · confiance .*99/),
    );
  });

  it("gère un code INSEE et un score absents", async () => {
    apiMocks.geocodeProperty.mockResolvedValue(
      makeProperty({ inseeCode: null, geocodeScore: null }),
    );
    const { notify } = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByTitle("Géocoder l'adresse via IGN"),
    );

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "success",
        expect.stringMatching(/Adresse géocodée : code INSEE absent · confiance .*0/),
      ),
    );
  });

  it("notifie les erreurs de géocodage avec repli générique", async () => {
    apiMocks.geocodeProperty.mockRejectedValueOnce(new Error("IGN indisponible"));
    const first = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByTitle("Géocoder l'adresse via IGN"),
    );
    await waitFor(() => expect(first.notify).toHaveBeenCalledWith("error", "IGN indisponible"));
    first.unmount();

    apiMocks.geocodeProperty.mockRejectedValueOnce("boom");
    const second = renderTab();
    fireEvent.click(
      within(getCard("Résidence principale")).getByTitle("Géocoder l'adresse via IGN"),
    );
    await waitFor(() =>
      expect(second.notify).toHaveBeenCalledWith("error", "Géocodage impossible."),
    );
  });
});

describe("RealEstateTab — suppression", () => {
  it("supprime après confirmation puis recharge la liste", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    apiMocks.deleteProperty.mockResolvedValue({ deleted: true });
    const { notify, onReload } = renderTab();
    const card = getCard("Résidence principale");
    const deleteButton = card.querySelector(".lucide-trash2")?.closest("button");
    expect(deleteButton).toBeTruthy();
    fireEvent.click(deleteButton!);

    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining("Résidence principale"));
    await waitFor(() =>
      expect(apiMocks.deleteProperty).toHaveBeenCalledWith("prop-1", "Romain"),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Bien supprimé.");
  });

  it("ne supprime rien si l'utilisateur annule la confirmation", () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    const { notify } = renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(card.querySelector(".lucide-trash2")!.closest("button")!);

    expect(apiMocks.deleteProperty).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("notifie l'échec de suppression", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    apiMocks.deleteProperty.mockRejectedValue(new Error("Suppression refusée"));
    const { notify } = renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(card.querySelector(".lucide-trash2")!.closest("button")!);

    await waitFor(() => expect(notify).toHaveBeenCalledWith("error", "Suppression refusée"));
  });
});

describe("RealEstateTab — modification", () => {
  it("préremplit le formulaire et envoie les champs modifiés", async () => {
    const { notify, onReload } = renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(card.querySelector(".lucide-pencil")!.closest("button")!);

    expect(screen.getByRole("heading", { name: "Modifier le bien", level: 2 })).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du bien/)).toHaveValue("Résidence principale");
    expect(screen.getByLabelText(/Surface habitable/)).toHaveValue("60");
    expect(screen.getByLabelText(/Prix d'achat/)).toHaveValue("300000");

    fireEvent.change(screen.getByLabelText(/Nom du bien/), {
      target: { value: "Résidence rénovée" },
    });
    fireEvent.change(screen.getByLabelText(/Valeur actuelle/), {
      target: { value: "400000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.updateProperty).toHaveBeenCalledWith(
        "prop-1",
        "Romain",
        expect.objectContaining({
          name: "Résidence rénovée",
          current_value: 400000,
          property_type: "APARTMENT",
          surface_m2: 60,
        }),
      ),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Bien mis à jour.");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Modifier le bien", level: 2 }),
      ).not.toBeInTheDocument(),
    );
  });

  it("n'envoie pas current_value si la valeur n'a pas changé", async () => {
    renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(card.querySelector(".lucide-pencil")!.closest("button")!);
    fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: "Nom modifié" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() => expect(apiMocks.updateProperty).toHaveBeenCalledTimes(1));
    const payload = apiMocks.updateProperty.mock.calls[0][2] as Record<string, unknown>;
    expect(payload.name).toBe("Nom modifié");
    expect(payload).not.toHaveProperty("current_value");
  });

  it("affiche l'erreur de modification et garde la modale ouverte", async () => {
    apiMocks.updateProperty.mockRejectedValue(new Error("Conflit de version"));
    const { notify } = renderTab();
    const card = getCard("Résidence principale");
    fireEvent.click(card.querySelector(".lucide-pencil")!.closest("button")!);
    fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: "Autre nom" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(await screen.findByText("Conflit de version")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Modifier le bien", level: 2 })).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("RealEstateTab — ajout", () => {
  it("valide le nom et la surface obligatoires", () => {
    renderTab([]);
    openCreateModal();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByText("Le nom du bien est requis.")).toBeInTheDocument();
    expect(apiMocks.createProperty).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: "Studio" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      screen.getByText("La surface habitable est requise pour une maison ou un appartement."),
    ).toBeInTheDocument();
    expect(apiMocks.createProperty).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Surface habitable/), { target: { value: "-4" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      screen.getByText("La surface habitable est requise pour une maison ou un appartement."),
    ).toBeInTheDocument();
  });

  it("crée un bien avec conversion des nombres, cases et champs optionnels", async () => {
    const { notify, onReload } = renderTab([]);
    openCreateModal();

    fireEvent.change(screen.getByLabelText(/Nom du bien/), {
      target: { value: "  Maison familiale  " },
    });
    fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "HOUSE" } });
    fireEvent.change(screen.getByLabelText(/Adresse/), { target: { value: "5 route du Parc" } });
    fireEvent.change(screen.getByLabelText(/Code postal/), { target: { value: "69006" } });
    fireEvent.change(screen.getByLabelText(/Ville/), { target: { value: "Lyon" } });
    fireEvent.change(screen.getByLabelText(/Surface habitable/), { target: { value: "125,5" } });
    fireEvent.change(screen.getByLabelText(/Terrain/), { target: { value: "1 200" } });
    fireEvent.change(screen.getByLabelText(/Pièces/), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText(/Chambres/), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/Salles de bain/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Étage"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/Étages de l'immeuble/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Année de construction/), { target: { value: "1985" } });
    fireEvent.change(screen.getByLabelText(/Garages/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Parkings/), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/DPE/), { target: { value: "B" } });
    fireEvent.click(screen.getByLabelText("Jardin"));
    fireEvent.click(screen.getByLabelText("Terrasse"));
    fireEvent.change(screen.getByLabelText(/Prix d'achat/), { target: { value: "320 000,50" } });
    fireEvent.change(screen.getByLabelText(/Date d'achat/), { target: { value: "2021-04-15" } });
    fireEvent.change(screen.getByLabelText(/Frais d'agence/), { target: { value: "8 000" } });
    fireEvent.change(screen.getByLabelText(/Frais de notaire/), { target: { value: "24000" } });
    fireEvent.change(screen.getByLabelText(/Travaux/), { target: { value: "15000" } });
    fireEvent.change(screen.getByLabelText(/Loyer annuel/), { target: { value: "14400" } });
    fireEvent.change(screen.getByLabelText(/Valeur actuelle/), { target: { value: "410000" } });

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() => expect(apiMocks.createProperty).toHaveBeenCalledTimes(1));
    expect(apiMocks.createProperty).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({
        name: "Maison familiale",
        address: "5 route du Parc",
        postal_code: "69006",
        city: "Lyon",
        property_type: "HOUSE",
        surface_m2: 125.5,
        land_m2: 1200,
        rooms: 6,
        bedrooms: 4,
        bathrooms: 2,
        floor_number: 1,
        floors_total: 2,
        has_elevator: false,
        has_garden: true,
        has_terrace: true,
        has_balcony: false,
        garage_count: 2,
        parking_count: 1,
        construction_year: 1985,
        energy_class: "B",
        purchase_price: 320000.5,
        purchase_date: "2021-04-15",
        agency_fees: 8000,
        notary_fees: 24000,
        works_cost: 15000,
        rental_income: 14400,
        current_value: 410000,
      }),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Bien ajouté.");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Ajouter un bien", level: 2 }),
      ).not.toBeInTheDocument(),
    );
  });

  it("autorise le type Autre sans surface et envoie des valeurs neutres", async () => {
    renderTab([]);
    openCreateModal();
    fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: "Cave" } });
    fireEvent.change(screen.getByLabelText(/^Type/), { target: { value: "OTHER" } });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() => expect(apiMocks.createProperty).toHaveBeenCalledTimes(1));
    expect(apiMocks.createProperty).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({
        name: "Cave",
        property_type: "OTHER",
        address: null,
        postal_code: null,
        city: null,
        surface_m2: null,
        land_m2: null,
        rooms: null,
        bedrooms: null,
        bathrooms: null,
        floor_number: null,
        floors_total: null,
        has_elevator: false,
        has_garden: false,
        has_terrace: false,
        has_balcony: false,
        garage_count: 0,
        parking_count: 0,
        construction_year: null,
        energy_class: null,
        purchase_price: null,
        purchase_date: null,
        agency_fees: null,
        notary_fees: null,
        works_cost: null,
        rental_income: 0,
      }),
    );
    const payload = apiMocks.createProperty.mock.calls[0][1] as Record<string, unknown>;
    expect(payload).not.toHaveProperty("current_value");
  });

  it("affiche l'erreur de création et garde la modale ouverte", async () => {
    apiMocks.createProperty.mockRejectedValue(new Error("Doublon détecté"));
    const { notify } = renderTab([]);
    openCreateModal();
    fillRequiredProperty();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(await screen.findByText("Doublon détecté")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ajouter un bien", level: 2 })).toBeInTheDocument();
    expect(notify).not.toHaveBeenCalled();
  });

  it("annule la création et réinitialise le formulaire", () => {
    renderTab([]);
    openCreateModal();
    fireEvent.change(screen.getByLabelText(/Nom du bien/), { target: { value: "Brouillon" } });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      screen.queryByRole("heading", { name: "Ajouter un bien", level: 2 }),
    ).not.toBeInTheDocument();

    openCreateModal();
    expect(screen.getByLabelText(/Nom du bien/)).toHaveValue("");
    expect(apiMocks.createProperty).not.toHaveBeenCalled();
  });
});
