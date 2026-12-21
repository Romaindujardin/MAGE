import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const apiMocks = vi.hoisted(() => ({
  getAllHoldings: vi.fn(),
  getConnections: vi.fn(),
  getOverview: vi.fn(),
}));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: () => ({ currentUser: "Romain" }),
}));

vi.mock("../../../src/contexts/CurrencyContext", async () => {
  const actual = await vi.importActual<typeof import("../../../src/contexts/CurrencyContext")>(
    "../../../src/contexts/CurrencyContext",
  );
  return {
    ...actual,
    useCurrency: () => ({
      currency: "EUR",
      formatMoney: (value: number | null | undefined) =>
        value == null ? "—" : `${value} €`,
    }),
  };
});

vi.mock("../../../src/services/mageApi", () => apiMocks);

vi.mock("../../../src/components/patrimoine/AccountsTab", () => ({
  default: (props: any) => (
    <div data-testid="accounts-tab">
      comptes:{props.accounts.map((a: any) => a.name).join(",")}
    </div>
  ),
}));
vi.mock("../../../src/components/patrimoine/CryptoTab", () => ({
  default: () => <div data-testid="crypto-tab">crypto-tab</div>,
}));
vi.mock("../../../src/components/patrimoine/ConnectionsTab", () => ({
  default: (props: any) => (
    <div data-testid="connections-tab">
      connexions:{props.connections.length}
    </div>
  ),
}));
vi.mock("../../../src/components/patrimoine/RealEstateTab", () => ({
  default: (props: any) => (
    <div data-testid="realestate-tab">
      biens:{props.properties.length}
    </div>
  ),
}));
vi.mock("../../../src/components/patrimoine/LoansTab", () => ({
  default: (props: any) => (
    <div data-testid="loans-tab">prêts:{props.loans.length}</div>
  ),
}));

import Patrimoine from "../../../src/pages/Patrimoine";

const makeOverview = (overrides: Record<string, any> = {}) => ({
  userId: "Romain",
  totals: { assets: 150000, debts: 20000, netWorth: 130000 },
  byType: { CHECKING: 5000, PEA: 145000, LOAN: -20000 },
  perOwner: { Romain: 130000 },
  fx: { base: "EUR", rates: {}, missing: [] },
  accounts: [
    {
      id: "a1",
      userId: "Romain",
      name: "Compte courant",
      type: "CHECKING",
      balance: 5000,
      currency: "EUR",
      ownerships: [],
    },
    {
      id: "a2",
      userId: "Romain",
      name: "PEA",
      type: "PEA",
      balance: 145000,
      currency: "EUR",
      ownerships: [],
    },
    {
      id: "c1",
      userId: "Romain",
      name: "Bitcoin",
      type: "CRYPTO",
      balance: 1000,
      currency: "EUR",
      ownerships: [],
    },
  ],
  properties: [{ id: "p1", name: "Appartement" }],
  loans: [{ id: "l1", name: "Crédit" }],
  counts: { accounts: 3, properties: 1, loans: 1, holdings: 4 },
  ...overrides,
});

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
};

const renderPage = (entry = "/patrimoine") =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/patrimoine" element={<Patrimoine />} />
        <Route path="/market" element={<div>Page marché</div>} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.getOverview.mockResolvedValue(makeOverview());
  apiMocks.getConnections.mockResolvedValue({
    connections: [
      { id: "conn1", institutionName: "BoursoBank" },
      { id: "conn2", institutionName: "BNP" },
    ],
    status: { available: true, configured: true },
  });
  apiMocks.getAllHoldings.mockResolvedValue([
    { id: "h1", accountId: "a2", ticker: "CW8" },
  ]);
});

describe("page Patrimoine", () => {
  it("affiche un chargement puis les données du profil", async () => {
    let resolveOverview!: (value: any) => void;
    apiMocks.getOverview.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOverview = resolve;
      }),
    );
    renderPage();
    expect(screen.getByText("Chargement du patrimoine…")).toBeInTheDocument();

    resolveOverview(makeOverview());
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Patrimoine" }),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText(/Profil de Romain/)).toBeInTheDocument();
    expect(apiMocks.getOverview).toHaveBeenCalledWith("Romain");
    expect(apiMocks.getConnections).toHaveBeenCalledWith("Romain");
    expect(apiMocks.getAllHoldings).toHaveBeenCalledWith("Romain");
  });

  it("affiche les cartes de synthèse et la répartition par enveloppe", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });

    expect(screen.getByText("Patrimoine net")).toBeInTheDocument();
    expect(screen.getByText("Actifs")).toBeInTheDocument();
    expect(screen.getByText("Dettes")).toBeInTheDocument();
    expect(screen.getByText("Ma situation")).toBeInTheDocument();
    expect(screen.getByText(/3 compte\(s\)/)).toBeInTheDocument();
    expect(screen.getByText(/1 prêt\(s\) suivi\(s\)/)).toBeInTheDocument();
    expect(screen.getByText("Répartition par enveloppe")).toBeInTheDocument();
    expect(screen.getAllByText("Comptes courants").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Immobilier").length).toBeGreaterThan(0);
  });

  it("filtre les comptes crypto de l'onglet Comptes et affiche les compteurs", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });

    expect(screen.getByTestId("accounts-tab")).toHaveTextContent(
      "comptes:Compte courant,PEA",
    );
    expect(screen.queryByText("Bitcoin")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Comptes/ })).toHaveTextContent(
      "2",
    );
    expect(screen.getByRole("button", { name: /Crypto/ })).toHaveTextContent(
      "1",
    );
  });

  it("affiche la part personnelle quand des parts de propriété existent", async () => {
    const overview = makeOverview();
    overview.accounts[0].ownerships = [
      { ownerName: "Romain", sharePercent: 60 },
    ] as any;
    apiMocks.getOverview.mockResolvedValueOnce(overview);
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(screen.getByText("Ma part (Romain)")).toBeInTheDocument();
    expect(
      screen.getByText("Après répartition des parts de propriété"),
    ).toBeInTheDocument();
  });

  it("affiche 0 € pour un compte partagé sans quote-part (DATA-06)", async () => {
    apiMocks.getOverview.mockResolvedValueOnce(
      makeOverview({
        totals: { assets: 5000, debts: 0, netWorth: 5000 },
        byType: { SAVINGS: 5000 },
        perOwner: { Romain: 0, Sophie: 5000 },
        accounts: [
          {
            id: "s1",
            userId: "Sophie",
            name: "Livret Sophie",
            type: "SAVINGS",
            balance: 5000,
            currency: "EUR",
            ownerships: [],
          },
        ],
        counts: { accounts: 1, properties: 0, loans: 0, holdings: 0 },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(screen.getByText("Ma part (Romain)")).toBeInTheDocument();
    expect(
      screen.getByText("Après répartition des parts de propriété").parentElement,
    ).toHaveTextContent("0 €");
  });

  it("pondère les totaux et la répartition par la part de propriété (FE-01)", async () => {
    apiMocks.getOverview.mockResolvedValueOnce(
      makeOverview({
        totals: { assets: 22000, debts: 0, netWorth: 22000 },
        byType: { CHECKING: 6000, SAVINGS: 10000, PEA: 6000 },
        perOwner: { Romain: 11000, Sophie: 11000 },
        accounts: [
          {
            id: "own",
            userId: "Romain",
            name: "Compte Romain",
            type: "CHECKING",
            balance: 1000,
            currency: "EUR",
            ownerships: [],
          },
          {
            id: "joint",
            userId: "Romain",
            name: "Livret Joint",
            type: "SAVINGS",
            balance: 10000,
            currency: "EUR",
            ownerships: [
              { ownerName: "Romain", sharePercent: 40 },
              { ownerName: "Sophie", sharePercent: 60 },
            ],
          },
          // Compte partagé en lecture seule sans quote-part : 0 pour Romain.
          {
            id: "read",
            userId: "Sophie",
            name: "Compte Lecture",
            type: "CHECKING",
            balance: 5000,
            currency: "EUR",
            ownerships: [],
          },
          {
            id: "pea",
            userId: "Romain",
            name: "PEA",
            type: "PEA",
            balance: 6000,
            currency: "EUR",
            ownerships: [],
          },
        ],
        counts: { accounts: 4, properties: 0, loans: 0, holdings: 0 },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    // 1 000 + 10 000 × 40 % + 0 (lecture seule) + 6 000 = 11 000 €.
    expect(
      screen.getByText("Patrimoine net").parentElement?.parentElement,
    ).toHaveTextContent(/11[\s\u202f]*000,00[\s\u202f]*€/);
    expect(
      screen.getByText("Ma part (Romain)").parentElement?.parentElement,
    ).toHaveTextContent(/11[\s\u202f]*000,00[\s\u202f]*€/);
    expect(screen.queryByText(/22[\s\u202f]*000,00[\s\u202f]*€/)).toBeNull();
    // Répartition pondérée : épargne 4 000 / 11 000 = 36 %, PEA 6 000 = 55 %,
    // comptes courants (1 000 + 0 en lecture seule) = 9 %.
    expect(screen.getByText("Épargne").parentElement).toHaveTextContent(/36\s?%/);
    expect(screen.getByText("PEA", { selector: "span" }).parentElement).toHaveTextContent(/55\s?%/);
    expect(screen.getByText("Comptes courants").parentElement).toHaveTextContent(/9\s?%/);
  });

  it("valorise titres, liquidités, devises, reliquat et prêt avec la part de propriété (FE-01)", async () => {
    apiMocks.getOverview.mockResolvedValueOnce(
      makeOverview({
        totals: { assets: 0, debts: 0, netWorth: 0 },
        byType: { CHECKING: 1000, SAVINGS: 10000, PEA: 9999, LOAN: -4000 },
        perOwner: { Romain: 3510, Sophie: 5000 },
        fx: { base: "EUR", rates: { USD: 0.9 }, missing: [] },
        accounts: [
          {
            id: "own",
            userId: "Romain",
            name: "Compte Romain",
            type: "CHECKING",
            balance: 1000,
            currency: "EUR",
            ownerships: [],
          },
          {
            id: "joint",
            userId: "Romain",
            name: "Livret Joint",
            type: "SAVINGS",
            balance: 10000,
            currency: "EUR",
            ownerships: [
              { ownerName: "Romain", sharePercent: 40 },
              { ownerName: "Sophie", sharePercent: 60 },
            ],
          },
          // PEA : liquidités 500 € + 2 × 100 USD × 0,9 = 680 €.
          // Parts 25 % Romain, 25 % Sophie : le reliquat de 50 % va au
          // propriétaire Romain, soit 75 % de 680 € = 510 €.
          {
            id: "pea",
            userId: "Romain",
            name: "PEA Partagé",
            type: "PEA",
            balance: 9999,
            cashBalance: 500,
            currency: "EUR",
            holdings: [
              {
                id: "h1",
                accountId: "pea",
                ticker: "TEST",
                name: "Test",
                quantity: 2,
                price: 100,
                currency: "USD",
                costBasis: 150,
              },
            ],
            ownerships: [
              { ownerName: "Romain", sharePercent: 25 },
              { ownerName: "Sophie", sharePercent: 25 },
            ],
          },
          {
            id: "loan",
            userId: "Romain",
            name: "Prêt Partagé",
            type: "LOAN",
            balance: -4000,
            currency: "EUR",
            ownerships: [
              { ownerName: "Romain", sharePercent: 50 },
              { ownerName: "Sophie", sharePercent: 50 },
            ],
          },
        ],
        counts: { accounts: 4, properties: 0, loans: 1, holdings: 1 },
      }),
    );
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    // Actifs : 1 000 + 4 000 + 510 = 5 510 € ; dettes : 2 000 € ; net : 3 510 €.
    expect(
      screen.getByText("Patrimoine net").parentElement?.parentElement,
    ).toHaveTextContent(/3[\s\u202f]*510,00[\s\u202f]*€/);
    expect(screen.getByText("Actifs").parentElement?.parentElement).toHaveTextContent(
      /5[\s\u202f]*510,00[\s\u202f]*€/,
    );
    expect(screen.getByText("Dettes").parentElement?.parentElement).toHaveTextContent(
      /2[\s\u202f]*000,00[\s\u202f]*€/,
    );
    expect(
      screen.getByText("Ma part (Romain)").parentElement?.parentElement,
    ).toHaveTextContent(/3[\s\u202f]*510,00[\s\u202f]*€/);
    // PEA pondéré : 510 / 5 510 = 9 %.
    expect(
      screen.getByText("PEA", { selector: "span" }).parentElement,
    ).toHaveTextContent(/9\s?%/);
    // Prêt pondéré : -2 000 / 5 510 → affiché en dette, sans pourcentage.
    expect(
      screen.getByText("Prêts", { selector: "span" }).parentElement,
    ).toHaveTextContent(/2[\s\u202f]*k[\s\u202f]*€/);
  });

  it("change d'onglet au clic", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });

    fireEvent.click(screen.getByRole("button", { name: /Crypto/ }));
    expect(screen.getByTestId("crypto-tab")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Connexions/ }));
    expect(screen.getByTestId("connections-tab")).toHaveTextContent(
      "connexions:2",
    );

    fireEvent.click(screen.getByRole("button", { name: /Immobilier/ }));
    expect(screen.getByTestId("realestate-tab")).toHaveTextContent("biens:1");

    fireEvent.click(screen.getByRole("button", { name: /Prêts/ }));
    expect(screen.getByTestId("loans-tab")).toHaveTextContent("prêts:1");

    fireEvent.click(screen.getByRole("button", { name: /Comptes/ }));
    expect(screen.getByTestId("accounts-tab")).toBeInTheDocument();
  });

  it("présélectionne l'onglet passé dans l'URL", async () => {
    renderPage("/patrimoine?tab=loans");
    await waitFor(() =>
      expect(screen.getByTestId("loans-tab")).toBeInTheDocument(),
    );
  });

  it("redirige l'ancien onglet market vers la page Marché", async () => {
    renderPage("/patrimoine?tab=market");
    await waitFor(() =>
      expect(screen.getByText("Page marché")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("location")).toHaveTextContent("/market");
  });

  it("affiche un succès et sélectionne l'onglet Connexions après un retour bancaire", async () => {
    renderPage("/patrimoine?connection=success");
    await screen.findByRole("heading", { name: "Patrimoine" });
    await waitFor(() =>
      expect(screen.getByTestId("connections-tab")).toBeInTheDocument(),
    );
    expect(
      screen.getByText("Connexion bancaire réussie et comptes synchronisés."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/patrimoine"),
    );
  });

  it("explique une connexion en attente de comptes", async () => {
    renderPage("/patrimoine?connection=pending");
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(
      screen.getByText(/Autorisation acceptée\. La banque n'a pas encore renvoyé les comptes/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("connections-tab")).toBeInTheDocument();
  });

  it("affiche le message d'erreur personnalisé d'une connexion échouée", async () => {
    renderPage("/patrimoine?connection=error&message=Refus%20de%20la%20banque");
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(screen.getByText("Refus de la banque")).toBeInTheDocument();
    expect(screen.getByTestId("connections-tab")).toBeInTheDocument();
  });

  it("affiche l'erreur de synthèse sans bloquer le reste de la page", async () => {
    apiMocks.getOverview.mockRejectedValueOnce(new Error("SQLite indisponible"));
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(
      screen.getByText("Serveur patrimoine indisponible"),
    ).toBeInTheDocument();
    expect(screen.getByText("SQLite indisponible")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Crypto/ })).toBeInTheDocument();
  });

  it("recharge toutes les données quand on clique sur Actualiser", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "Patrimoine" });
    expect(apiMocks.getOverview).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Actualiser/ }));
    await waitFor(() => expect(apiMocks.getOverview).toHaveBeenCalledTimes(2));
    expect(apiMocks.getConnections).toHaveBeenCalledTimes(2);
    expect(apiMocks.getAllHoldings).toHaveBeenCalledTimes(2);
  });
});
