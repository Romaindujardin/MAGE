// Tests du composant LoansTab : tableau des prêts, échéancier, création,
// modification, suppression et gestion des erreurs API.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoansTab from "../../../src/components/patrimoine/LoansTab";
import type {
  Loan,
  LoanSchedule,
  LoanSummary,
  Property,
} from "../../../src/types/mage";

const { apiMocks } = vi.hoisted(() => ({
  apiMocks: {
    createLoan: vi.fn(),
    updateLoan: vi.fn(),
    deleteLoan: vi.fn(),
    getLoanSchedule: vi.fn(),
  },
}));

vi.mock("../../../src/services/mageApi", () => apiMocks);

const makeLoan = (overrides: Partial<Loan> = {}): Loan => ({
  id: "loan-1",
  userId: "Romain",
  accountId: "acc-loan-1",
  propertyId: null,
  name: "Prêt résidence principale",
  lender: "BNP",
  principal: 250000,
  annualRate: 3.5,
  startDate: "2025-01-01",
  endDate: "2045-01-01",
  termMonths: 240,
  monthlyPayment: null,
  insuranceMonthly: 45,
  fileFees: 1500,
  createdAt: "2025-01-01T00:00:00.000Z",
  ...overrides,
});

const makeProperty = (overrides: Partial<Property> = {}): Property => ({
  id: "prop-1",
  userId: "Romain",
  accountId: null,
  name: "Résidence principale",
  address: null,
  postalCode: null,
  city: null,
  country: "France",
  inseeCode: null,
  latitude: null,
  longitude: null,
  geocodeScore: null,
  propertyType: "HOUSE",
  surfaceM2: 110,
  landM2: 400,
  rooms: 5,
  bedrooms: 4,
  bathrooms: 2,
  floorNumber: null,
  floorsTotal: null,
  hasElevator: false,
  hasGarden: true,
  hasTerrace: false,
  hasBalcony: false,
  garageCount: 1,
  parkingCount: 1,
  constructionYear: 1995,
  energyClass: "D",
  purchasePrice: 320000,
  purchaseDate: "2020-06-01",
  agencyFees: 0,
  notaryFees: 0,
  worksCost: 0,
  rentalIncome: 0,
  valuationMode: "ESTIMATED",
  currentValue: 350000,
  lastValuedAt: "2026-01-01",
  createdAt: "2020-06-01T00:00:00.000Z",
  ...overrides,
});

const makeSchedule = (
  overrides: Partial<LoanSummary> = {},
  id = "loan-1",
): LoanSchedule => ({
  installments: [
    {
      number: 1,
      date: "2025-02-01",
      capital: 500,
      interest: 700,
      insurance: 45,
      totalPayment: 1245,
      remainingBalance: 249500,
    },
    {
      number: 2,
      date: "2025-03-01",
      capital: 505,
      interest: 695,
      insurance: 45,
      totalPayment: 1245,
      remainingBalance: 248995,
    },
  ],
  summary: {
    principal: 250000,
    annualRate: 3.5,
    months: 240,
    monthlyPayment: 1245,
    basePayment: 1200,
    insuranceMonthly: 45,
    totalInterest: 98760,
    totalInsurance: 10800,
    totalCost: 109560,
    paidInstallments: 24,
    remainingInstallments: 216,
    remainingBalance: id === "loan-1" ? 238000 : 100000,
    totalPaid: 29880,
    startDate: "2025-01-01",
    endDate: "2045-01-01",
    nextPaymentDate: "2025-03-01",
    ...overrides,
  },
});

const renderTab = (
  props: Partial<React.ComponentProps<typeof LoansTab>> = {},
) => {
  const defaults = {
    userId: "Romain",
    loans: [makeLoan()],
    properties: [makeProperty()],
    onReload: vi.fn().mockResolvedValue(undefined),
    notify: vi.fn(),
  };
  const result = render(<LoansTab {...defaults} {...props} />);
  return { ...result, ...defaults, ...props };
};

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.createLoan.mockResolvedValue({ loan: makeLoan() });
  apiMocks.updateLoan.mockResolvedValue(makeLoan());
  apiMocks.deleteLoan.mockResolvedValue({ deleted: true });
  apiMocks.getLoanSchedule.mockImplementation((loanId: string) =>
    Promise.resolve(makeSchedule({}, loanId)),
  );
  Object.defineProperty(window, "confirm", {
    value: vi.fn(() => true),
    writable: true,
    configurable: true,
  });
});

describe("LoansTab — affichage et synthèse", () => {
  it("affiche l'état vide et les totaux à zéro sans prêt", async () => {
    renderTab({ loans: [] });

    expect(await screen.findByText("Aucun prêt")).toBeInTheDocument();
    expect(
      screen.getByText(/Ajoutez un prêt immobilier pour suivre/),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ }),
    ).toHaveLength(2);
    expect(apiMocks.getLoanSchedule).not.toHaveBeenCalled();
    const remaining = screen.getByText("Capital restant dû").parentElement;
    expect(remaining).toHaveTextContent(/0,00\s?€/);
  });

  it("charge les échéanciers et affiche les informations d'un prêt", async () => {
    renderTab();

    expect(
      await screen.findByText("Prêt résidence principale"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getLoanSchedule).toHaveBeenCalledWith("loan-1", "Romain"),
    );
    expect(
      (await screen.findAllByText(/238\s?000,00\s?€/)).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("BNP")).toBeInTheDocument();
    expect(screen.getByText(/3,5\s?%/)).toBeInTheDocument();
    expect(screen.getAllByText(/1\s?245,00\s?€/).length).toBeGreaterThan(0);
    expect(screen.getByText(/250\s?000,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText(/24 \/ 240 échéances payées/)).toBeInTheDocument();
    expect(screen.getByText(/10,0\s?%|10\s?%/)).toBeInTheDocument();
    const progressBar = screen
      .getByText(/24 \/ 240 échéances payées/)
      .parentElement?.nextElementSibling?.firstElementChild;
    expect(progressBar).toHaveStyle({ width: "10%" });
  });

  it("additionne les totaux de tous les échéanciers", async () => {
    const loans = [
      makeLoan({ id: "loan-1", name: "Prêt A" }),
      makeLoan({ id: "loan-2", name: "Prêt B", principal: 100000 }),
    ];
    apiMocks.getLoanSchedule.mockImplementation((loanId: string) =>
      Promise.resolve(
        makeSchedule(
          loanId === "loan-1"
            ? {
                remainingBalance: 100000,
                monthlyPayment: 500,
                totalInterest: 20000,
              }
            : {
                remainingBalance: 50000,
                monthlyPayment: 400,
                totalInterest: 10000,
              },
          loanId,
        ),
      ),
    );

    renderTab({ loans });

    await screen.findByText("Prêt A");
    await screen.findByText("Prêt B");
    expect(
      screen.getByText("Capital restant dû").parentElement,
    ).toHaveTextContent(/150\s?000,00\s?€/);
    expect(
      screen.getByText("Mensualités (assurance incluse)").parentElement,
    ).toHaveTextContent(/900,00\s?€/);
    expect(screen.getAllByText("Intérêts totaux")[0].parentElement).toHaveTextContent(
      /30\s?000,00\s?€/,
    );
  });

  it("pondère les totaux par la part de propriété du compte (FE-01)", async () => {
    renderTab({ accountShares: { "acc-loan-1": 0.5 } });
    expect(
      await screen.findByText("Prêt résidence principale"),
    ).toBeInTheDocument();
    const remaining = screen.getByText("Capital restant dû").parentElement;
    await waitFor(() =>
      expect(remaining).toHaveTextContent(/119\s?000,00\s?€/),
    );
    expect(
      screen.getByText("Mensualités (assurance incluse)").parentElement,
    ).toHaveTextContent(/622,50\s?€/);
    expect(
      screen.getAllByText("Intérêts totaux")[0].parentElement,
    ).toHaveTextContent(/49\s?380,00\s?€/);
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    expect(within(card).getByText(/Ma part · 50\s?%/)).toBeInTheDocument();
    await waitFor(() =>
      expect(within(card).getByText(/ma part : 119\s?000,00\s?€/)).toBeInTheDocument(),
    );
    expect(within(card).getByText(/ma part : 125\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 622,50\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 49\s?380,00\s?€/)).toBeInTheDocument();
    expect(within(card).queryByText("Lecture seule")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /Modifier/ })).toBeInTheDocument();
  });

  it("affiche la part et le statut lecture seule d'un prêt partagé (FE-01)", async () => {
    renderTab({ userId: "Julie", accountShares: { "acc-loan-1": 0.4 } });

    expect(
      screen.getByText("Prêt résidence principale"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText("Capital restant dû").parentElement).toHaveTextContent(
        /95\s?200,00\s?€/,
      ),
    );
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    // Capital restant brut conservé, part pondérée affichée à côté.
    expect(within(card).getByText(/238\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/Ma part · 40\s?%/)).toBeInTheDocument();
    await waitFor(() =>
      expect(within(card).getByText(/ma part : 95\s?200,00\s?€/)).toBeInTheDocument(),
    );
    expect(within(card).getByText(/ma part : 100\s?000,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 498,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText(/ma part : 39\s?504,00\s?€/)).toBeInTheDocument();
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
    expect(
      within(card).getByText(
        "Prêt partagé en lecture seule : seul le propriétaire peut le modifier.",
      ),
    ).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /Échéancier/ })).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: /Modifier/ }),
    ).not.toBeInTheDocument();
    expect(card.querySelector(".lucide-trash2")).toBeNull();
  });

  it("exclut un prêt en lecture seule sans part des totaux (FE-01)", async () => {
    renderTab({ userId: "Julie", accountShares: { "acc-loan-1": 0 } });

    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() =>
      expect(screen.getByText("Capital restant dû").parentElement).toHaveTextContent(
        /0,00\s?€/,
      ),
    );
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    expect(within(card).getByText(/Ma part · 0\s?%/)).toBeInTheDocument();
    await waitFor(() =>
      expect(within(card).getAllByText(/ma part : 0,00\s?€/).length).toBeGreaterThanOrEqual(4),
    );
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: /Modifier/ }),
    ).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /Échéancier/ })).toBeInTheDocument();
  });

  it("compte un prêt non détenu pour 0 % si le compte est absent des parts (FE-01)", async () => {
    renderTab({ userId: "Julie" });

    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() =>
      expect(screen.getByText("Capital restant dû").parentElement).toHaveTextContent(
        /0,00\s?€/,
      ),
    );
    expect(
      screen.getByText("Totaux pondérés par ma part de propriété."),
    ).toBeInTheDocument();
    expect(within(card).getByText(/Ma part · 0\s?%/)).toBeInTheDocument();
    expect(within(card).getByText("Lecture seule")).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: /Modifier/ }),
    ).not.toBeInTheDocument();
  });

  it("affiche le prêteur par défaut et le bien associé", async () => {
    const loans = [
      makeLoan({ id: "loan-1", name: "Prêt avec bien", propertyId: "prop-1" }),
      makeLoan({
        id: "loan-2",
        name: "Prêt sans prêteur",
        lender: null,
        propertyId: "inconnu",
      }),
    ];
    renderTab({ loans });

    expect(await screen.findByText("Prêt avec bien")).toBeInTheDocument();
    expect(
      screen.getByText(/BNP · Résidence principale/),
    ).toBeInTheDocument();
    expect(await screen.findByText("Prêt sans prêteur")).toBeInTheDocument();
    expect(screen.getByText("Prêteur non renseigné")).toBeInTheDocument();
    expect(screen.queryByText(/Prêteur non renseigné ·/)).not.toBeInTheDocument();
  });

  it("affiche des tirets et la date de fin du prêt si l'échéancier échoue", async () => {
    apiMocks.getLoanSchedule.mockRejectedValue(new Error("Calcul impossible"));
    renderTab({
      loans: [
        makeLoan({
          name: "Prêt sans échéancier",
          endDate: "2040-06-30",
        }),
      ],
    });

    const card = (await screen.findByText("Prêt sans échéancier")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() => expect(apiMocks.getLoanSchedule).toHaveBeenCalled());
    await waitFor(() => {
      expect(within(card).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    });
    expect(within(card).getByText(/30 juin 2040|juin 2040/)).toBeInTheDocument();
    expect(within(card).queryByText(/échéances payées/)).not.toBeInTheDocument();
  });

  it("met à jour les échéanciers quand la liste des prêts change", async () => {
    const loanA = makeLoan({ id: "loan-1", name: "Prêt A" });
    const loanB = makeLoan({ id: "loan-2", name: "Prêt B" });
    const { rerender, userId, properties, onReload, notify } = renderTab({
      loans: [loanA],
    });

    await screen.findByText("Prêt A");
    await waitFor(() =>
      expect(apiMocks.getLoanSchedule).toHaveBeenCalledWith("loan-1", "Romain"),
    );

    rerender(
      <LoansTab
        userId={userId}
        loans={[loanA, loanB]}
        properties={properties}
        onReload={onReload}
        notify={notify}
      />,
    );

    expect(await screen.findByText("Prêt B")).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getLoanSchedule).toHaveBeenCalledWith("loan-2", "Romain"),
    );
    expect(await screen.findByText(/100\s?000,00\s?€/)).toBeInTheDocument();
  });
});

describe("LoansTab — échéancier", () => {
  it("ouvre la modale d'échéancier, affiche le chargement puis le tableau", async () => {
    let resolveInitial: (value: LoanSchedule) => void = () => {};
    let resolveDetail: (value: LoanSchedule) => void = () => {};
    apiMocks.getLoanSchedule
      .mockImplementationOnce(
        () =>
          new Promise<LoanSchedule>((resolve) => {
            resolveInitial = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<LoanSchedule>((resolve) => {
            resolveDetail = resolve;
          }),
      );

    renderTab();
    expect(
      await screen.findByText("Prêt résidence principale"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(apiMocks.getLoanSchedule).toHaveBeenCalledTimes(1),
    );

    fireEvent.click(screen.getByRole("button", { name: /Échéancier/ }));

    expect(
      screen.getByRole("heading", {
        name: /Échéancier — Prêt résidence principale/,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Calcul de l'échéancier…")).toBeInTheDocument();
    expect(apiMocks.getLoanSchedule).toHaveBeenCalledTimes(2);

    resolveDetail(makeSchedule({ paidInstallments: 1 }));
    resolveInitial(makeSchedule({ paidInstallments: 1 }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByText(/Coût total du crédit/)).toBeInTheDocument();
    expect(screen.getByText(/109\s?560,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText(/249\s?500,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText(/01 févr\. 2025|févr\. 2025/)).toBeInTheDocument();
    expect(
      screen.getByText(/Les échéances déjà payées sont grisées/),
    ).toBeInTheDocument();
    expect(screen.getByText("Fermer")).toBeInTheDocument();
  });

  it("signale une erreur et affiche le message d'indisponibilité si l'échéancier échoue", async () => {
    apiMocks.getLoanSchedule.mockRejectedValue(
      new Error("Service d'échéancier indisponible"),
    );
    const { notify } = renderTab();

    await screen.findByText(/Prêt résidence principale/);
    await waitFor(() => expect(apiMocks.getLoanSchedule).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: /Échéancier/ }));

    expect(
      await screen.findByText(
        "Échéancier indisponible : vérifiez la date de début et la durée.",
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "error",
        "Service d'échéancier indisponible",
      ),
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("ferme la modale d'échéancier avec le bouton Fermer", async () => {
    renderTab();
    await screen.findAllByText(/238\s?000,00\s?€/);
    fireEvent.click(screen.getByRole("button", { name: /Échéancier/ }));
    expect(await screen.findByText("Fermer")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Fermer"));

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: /Échéancier —/ }),
      ).not.toBeInTheDocument(),
    );
  });
});

describe("LoansTab — formulaire de création", () => {
  it("ouvre la modale et valide les champs obligatoires", async () => {
    renderTab({ loans: [] });
    await screen.findByText("Aucun prêt");

    fireEvent.click(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ })[0],
    );
    expect(
      screen.getByRole("heading", { name: "Ajouter un prêt" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      await screen.findByText("Le nom du prêt est requis."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Nom du prêt/), {
      target: { value: "Prêt travaux" },
    });
    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      await screen.findByText(
        "Le capital emprunté doit être supérieur à zéro.",
      ),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "120000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      await screen.findByText("La date de début est requise."),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Date de début/), {
      target: { value: "2026-01-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      await screen.findByText(
        "Renseignez une durée en mois ou une date de fin.",
      ),
    ).toBeInTheDocument();
    expect(apiMocks.createLoan).not.toHaveBeenCalled();
  });

  it("crée un prêt en convertissant les montants et les champs optionnels", async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    renderTab({ loans: [], onReload, notify });
    await screen.findByText("Aucun prêt");

    fireEvent.click(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ })[0],
    );
    fireEvent.change(screen.getByLabelText(/Nom du prêt/), {
      target: { value: "  Prêt travaux  " },
    });
    fireEvent.change(screen.getByLabelText(/Prêteur/), {
      target: { value: " BoursoBank " },
    });
    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "120 000,5" },
    });
    fireEvent.change(screen.getByLabelText(/Taux annuel/), {
      target: { value: "2,9" },
    });
    fireEvent.change(screen.getByLabelText(/Date de début/), {
      target: { value: "2026-01-15" },
    });
    fireEvent.change(screen.getByLabelText(/Durée \(mois\)/), {
      target: { value: "180,4" },
    });
    fireEvent.change(screen.getByLabelText(/Assurance mensuelle/), {
      target: { value: "25" },
    });
    fireEvent.change(screen.getByLabelText(/Frais de dossier/), {
      target: { value: "900" },
    });
    fireEvent.change(screen.getByLabelText(/Bien financé/), {
      target: { value: "prop-1" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() =>
      expect(apiMocks.createLoan).toHaveBeenCalledWith("Romain", {
        name: "Prêt travaux",
        lender: "BoursoBank",
        principal: 120000.5,
        annual_rate: 2.9,
        start_date: "2026-01-15",
        end_date: null,
        term_months: 180,
        monthly_payment: null,
        insurance_monthly: 25,
        file_fees: 900,
        property_id: "prop-1",
      }),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith(
      "success",
      "Prêt ajouté et compte de dette créé.",
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Ajouter un prêt" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("garde la modale ouverte et affiche l'erreur si la création échoue", async () => {
    apiMocks.createLoan.mockRejectedValue(new Error("Prêt en doublon"));
    const onReload = vi.fn();
    const notify = vi.fn();
    renderTab({ loans: [], onReload, notify });
    await screen.findByText("Aucun prêt");

    fireEvent.click(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ })[0],
    );
    fireEvent.change(screen.getByLabelText(/Nom du prêt/), {
      target: { value: "Prêt en double" },
    });
    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "100000" },
    });
    fireEvent.change(screen.getByLabelText(/Date de début/), {
      target: { value: "2026-02-01" },
    });
    fireEvent.change(screen.getByLabelText(/Durée \(mois\)/), {
      target: { value: "120" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(await screen.findByText("Prêt en doublon")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Ajouter un prêt" }),
    ).toBeInTheDocument();
    expect(onReload).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Ajouter" }),
    ).not.toBeDisabled();
  });

  it("remplit le formulaire avec une date de fin alternative", async () => {
    apiMocks.createLoan.mockResolvedValue({ loan: makeLoan() });
    renderTab({ loans: [] });
    await screen.findByText("Aucun prêt");

    fireEvent.click(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ })[0],
    );
    fireEvent.change(screen.getByLabelText(/Nom du prêt/), {
      target: { value: "Prêt court" },
    });
    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "50000" },
    });
    fireEvent.change(screen.getByLabelText(/Date de début/), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(screen.getByLabelText(/Durée \(mois\)/), {
      target: { value: "60" },
    });
    expect(screen.getByLabelText(/Durée \(mois\)/)).toHaveValue("60");

    fireEvent.change(screen.getByLabelText(/Date de fin/), {
      target: { value: "2030-01-01" },
    });
    expect(screen.getByLabelText(/Date de fin/)).toHaveValue("2030-01-01");
    expect(screen.getByLabelText(/Durée \(mois\)/)).toHaveValue("");

    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    await waitFor(() =>
      expect(apiMocks.createLoan).toHaveBeenCalledWith(
        "Romain",
        expect.objectContaining({
          term_months: null,
          end_date: "2030-01-01",
        }),
      ),
    );
  });

  it("annule la création sans appeler l'API", async () => {
    renderTab({ loans: [] });
    await screen.findByText("Aucun prêt");
    fireEvent.click(
      screen.getAllByRole("button", { name: /Ajouter un prêt/ })[0],
    );
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Ajouter un prêt" }),
      ).not.toBeInTheDocument(),
    );
    expect(apiMocks.createLoan).not.toHaveBeenCalled();
  });
});

describe("LoansTab — modification et suppression", () => {
  it("préremplit la modale de modification et enregistre les changements", async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    renderTab({ onReload, notify });
    await screen.findAllByText(/238\s?000,00\s?€/);

    fireEvent.click(screen.getByRole("button", { name: /Modifier/ }));

    expect(
      screen.getByRole("heading", { name: "Modifier le prêt" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du prêt/)).toHaveValue(
      "Prêt résidence principale",
    );
    expect(screen.getByLabelText(/Prêteur/)).toHaveValue("BNP");
    expect(screen.getByLabelText(/Capital emprunté/)).toHaveValue("250000");
    expect(screen.getByLabelText(/Taux annuel/)).toHaveValue("3.5");
    expect(screen.getByLabelText(/Date de début/)).toHaveValue("2025-01-01");
    expect(screen.getByLabelText(/Durée \(mois\)/)).toHaveValue("240");
    expect(screen.getByLabelText(/Assurance mensuelle/)).toHaveValue("45");
    expect(screen.getByLabelText(/Frais de dossier/)).toHaveValue("1500");

    fireEvent.change(screen.getByLabelText(/Nom du prêt/), {
      target: { value: "Prêt principal renommé" },
    });
    fireEvent.change(screen.getByLabelText(/Capital emprunté/), {
      target: { value: "260000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    await waitFor(() =>
      expect(apiMocks.updateLoan).toHaveBeenCalledWith(
        "loan-1",
        "Romain",
        expect.objectContaining({
          name: "Prêt principal renommé",
          principal: 260000,
          annual_rate: 3.5,
          lender: "BNP",
          start_date: "2025-01-01",
          term_months: 240,
          insurance_monthly: 45,
          file_fees: 1500,
        }),
      ),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Prêt mis à jour.");
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Modifier le prêt" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("affiche l'erreur de modification et conserve la modale ouverte", async () => {
    apiMocks.updateLoan.mockRejectedValue(new Error("Mise à jour refusée"));
    renderTab();
    await screen.findAllByText(/238\s?000,00\s?€/);
    fireEvent.click(screen.getByRole("button", { name: /Modifier/ }));
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));

    expect(await screen.findByText("Mise à jour refusée")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Modifier le prêt" }),
    ).toBeInTheDocument();
  });

  it("supprime un prêt après confirmation", async () => {
    const onReload = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    const confirmMock = window.confirm as unknown as ReturnType<typeof vi.fn>;
    renderTab({ onReload, notify });
    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() => expect(apiMocks.getLoanSchedule).toHaveBeenCalled());

    const buttons = within(card).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);

    expect(confirmMock).toHaveBeenCalledWith(
      expect.stringContaining("Prêt résidence principale"),
    );
    await waitFor(() =>
      expect(apiMocks.deleteLoan).toHaveBeenCalledWith("loan-1", "Romain"),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    expect(notify).toHaveBeenCalledWith("success", "Prêt supprimé.");
  });

  it("ne supprime rien si la confirmation est annulée", async () => {
    const onReload = vi.fn();
    const notify = vi.fn();
    Object.defineProperty(window, "confirm", {
      value: vi.fn(() => false),
      writable: true,
      configurable: true,
    });
    renderTab({ onReload, notify });
    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() => expect(apiMocks.getLoanSchedule).toHaveBeenCalled());

    const buttons = within(card).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);

    expect(apiMocks.deleteLoan).not.toHaveBeenCalled();
    expect(onReload).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("signale l'erreur si la suppression échoue", async () => {
    apiMocks.deleteLoan.mockRejectedValue(new Error("Suppression refusée"));
    const onReload = vi.fn();
    const notify = vi.fn();
    renderTab({ onReload, notify });
    const card = (await screen.findByText("Prêt résidence principale")).closest(
      ".rounded-xl",
    ) as HTMLElement;
    await waitFor(() => expect(apiMocks.getLoanSchedule).toHaveBeenCalled());

    const buttons = within(card).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("error", "Suppression refusée"),
    );
    expect(onReload).not.toHaveBeenCalled();
  });
});
