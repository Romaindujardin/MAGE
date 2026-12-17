import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CsvImportModal } from "../../../src/components/patrimoine/CsvImportModal";
import type { MageAccount } from "../../../src/types/mage";

const { importAccountCsvMock } = vi.hoisted(() => ({
  importAccountCsvMock: vi.fn(),
}));

vi.mock("../../../src/services/mageApi", () => ({
  importAccountCsv: importAccountCsvMock,
}));

const accounts: MageAccount[] = [
  {
    id: "acc-1",
    userId: "Romain",
    provider: "manual",
    externalId: null,
    connectionId: null,
    name: "Compte courant",
    type: "CHECKING",
    currency: "EUR",
    balance: 2500,
    cashBalance: null,
    availableBalance: null,
    iban: null,
    isManual: true,
    isArchived: false,
    color: null,
    metadata: {},
    lastSyncAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const HOLDINGS_CSV = [
  "Nom;ISIN;Parts;Cours;Valorisation",
  "Fonds A;FR0000000001;10;100,50;1005,00",
  "Fonds B;FR0000000002;2;50,00;100,00",
].join("\n");

const TRANSACTIONS_CSV = [
  "Date;Libellé;Débit;Crédit;Catégorie",
  "01/02/2026;Salaire;;2500,00;Revenu",
  "02/02/2026;Loyer;800,00;;Logement",
].join("\n");

const renderModal = (
  props: Partial<React.ComponentProps<typeof CsvImportModal>> = {},
) => {
  const onClose = vi.fn();
  const onSuccess = vi.fn().mockResolvedValue(undefined);
  const result = render(
    <CsvImportModal
      open
      onClose={onClose}
      userId="Romain"
      accounts={accounts}
      onSuccess={onSuccess}
      {...props}
    />,
  );
  return { ...result, onClose, onSuccess };
};

const uploadCsv = async (csv: string, name: string) => {
  const input = document.querySelector("#csv-file-input") as HTMLInputElement;
  expect(input).not.toBeNull();
  const file = new File([csv], name, { type: "text/csv" });
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
};

describe("CsvImportModal", () => {
  beforeEach(() => {
    importAccountCsvMock.mockReset();
    importAccountCsvMock.mockResolvedValue({
      importedCount: 2,
      totalValue: 1105,
      account: { id: "acc-new", name: "Natixis PEE" },
    });
  });

  it("ne rend rien quand la modale est fermée", () => {
    const { container } = render(
      <CsvImportModal
        open={false}
        onClose={vi.fn()}
        userId="Romain"
        accounts={accounts}
        onSuccess={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("affiche l'étape 1 avec la zone de dépôt et le bouton Suivant désactivé", () => {
    renderModal();
    expect(
      screen.getByText("Importation CSV — Compte & Portefeuille"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Glissez votre export CSV ici ou cliquez pour parcourir"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    ).toBeDisabled();
  });

  it("détecte un fichier de positions, préremplit le compte et importe", async () => {
    renderModal();
    await uploadCsv(HOLDINGS_CSV, "Natixis_PEE.csv");

    await waitFor(() =>
      expect(screen.getByText("Natixis_PEE.csv")).toBeInTheDocument(),
    );
    expect(screen.getByText(/2 lignes détectées/)).toBeInTheDocument();
    const nameInput = screen.getByPlaceholderText(
      "Ex: Natixis - PEE Safran, Gresham...",
    ) as HTMLInputElement;
    expect(nameInput.value).toBe("Natixis PEE");
    const selects = screen.getAllByRole("combobox");
    expect((selects[0] as HTMLSelectElement).value).toBe("EMPLOYEE_SAVINGS");

    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    expect(
      screen.getByText("Correspondance des colonnes (Positions)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Point-virgule (;)")).toBeInTheDocument();
    expect(screen.getByText("Aperçu en direct (5 premières lignes)")).toBeInTheDocument();
    expect(screen.getByText("Fonds A")).toBeInTheDocument();
    expect(screen.getByText("Fonds B")).toBeInTheDocument();
    expect(screen.getByText("2 lignes prêtes")).toBeInTheDocument();
    expect(screen.getByText(/Format détecté :/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Importer 2 lignes" }));
    expect(
      await screen.findByRole("heading", { name: "Importation réussie !" }),
    ).toBeInTheDocument();

    expect(importAccountCsvMock).toHaveBeenCalledWith(
      "Romain",
      expect.objectContaining({
        mode: "HOLDINGS",
        newAccount: {
          name: "Natixis PEE",
          type: "EMPLOYEE_SAVINGS",
          currency: "EUR",
        },
      }),
    );
    const payload = importAccountCsvMock.mock.calls[0][1];
    expect(payload.items).toHaveLength(2);
    expect(payload.accountId).toBeUndefined();
    expect(payload.items[0]).toEqual(
      expect.objectContaining({
        name: "Fonds A",
        isin: "FR0000000001",
        quantity: 10,
      }),
    );
    expect(screen.getByText("2 positions")).toBeInTheDocument();
    expect(screen.getByText(/1\s?105,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText("Natixis PEE")).toBeInTheDocument();
  });

  it("appelle onSuccess et permet de terminer après import", async () => {
    const { onSuccess, onClose } = renderModal();
    await uploadCsv(HOLDINGS_CSV, "PEA.csv");
    await waitFor(() => expect(screen.getByText("PEA.csv")).toBeInTheDocument());
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Importer 2 lignes" }));
    await screen.findByRole("heading", { name: "Importation réussie !" });
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith();
    fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("importe des transactions vers un compte existant présélectionné", async () => {
    importAccountCsvMock.mockResolvedValue({
      importedCount: 2,
      totalValue: 1700,
      account: { id: "acc-1", name: "Compte courant" },
    });
    renderModal({ preselectedAccountId: "acc-1" });
    expect(screen.getByText("Compte existant").closest("button")).toHaveClass(
      "border-[#c8a55e]",
    );
    expect(screen.getByDisplayValue(/Compte courant/)).toBeInTheDocument();

    await uploadCsv(TRANSACTIONS_CSV, "releve.csv");
    await waitFor(() =>
      expect(screen.getByText("releve.csv")).toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    expect(
      screen.getByText("Correspondance des colonnes (Transactions)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Salaire")).toBeInTheDocument();
    expect(screen.getByText("Loyer")).toBeInTheDocument();
    expect(screen.getByText(/-800,00\s?€/)).toBeInTheDocument();
    expect(screen.getByText("2 lignes prêtes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Importer 2 lignes" }));
    await waitFor(() =>
      expect(importAccountCsvMock).toHaveBeenCalledWith(
        "Romain",
        expect.objectContaining({ mode: "TRANSACTIONS", accountId: "acc-1" }),
      ),
    );
    expect(importAccountCsvMock.mock.calls[0][1].newAccount).toBeUndefined();
    expect(importAccountCsvMock.mock.calls[0][1].items[0]).toEqual(
      expect.objectContaining({ label: "Salaire", amount: 2500 }),
    );
    expect(screen.getByText("2 transactions")).toBeInTheDocument();
  });

  it("exige un nom pour un nouveau compte", async () => {
    renderModal();
    await uploadCsv(HOLDINGS_CSV, "fonds.csv");
    await waitFor(() => expect(screen.getByText("fonds.csv")).toBeInTheDocument());
    const nameInput = screen.getByDisplayValue("fonds");
    fireEvent.change(nameInput, { target: { value: "   " } });
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    expect(
      screen.getByText(
        "Veuillez nommer le nouveau compte à créer (ex: Natixis - PEE, Gresham...).",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Correspondance des colonnes (Positions)"),
    ).toBeNull();
  });

  it("exige un compte existant quand aucun compte n'est disponible", async () => {
    renderModal({ accounts: [] });
    fireEvent.click(screen.getByText("Compte existant").closest("button")!);
    await uploadCsv(HOLDINGS_CSV, "PEA.csv");
    await waitFor(() => expect(screen.getByText("PEA.csv")).toBeInTheDocument());
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    expect(
      screen.getByText("Veuillez sélectionner un compte de destination existant."),
    ).toBeInTheDocument();
  });

  it("affiche l'erreur de l'API d'import et reste à l'étape 2", async () => {
    importAccountCsvMock.mockRejectedValue(new Error("Ligne invalide"));
    renderModal();
    await uploadCsv(HOLDINGS_CSV, "PEA.csv");
    await waitFor(() => expect(screen.getByText("PEA.csv")).toBeInTheDocument());
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Importer 2 lignes" }));
    expect(await screen.findByText("Ligne invalide")).toBeInTheDocument();
    expect(
      screen.getByText("Correspondance des colonnes (Positions)"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Importer 2 lignes" })).toBeEnabled();
  });

  it("permet de revenir à l'étape 1 et d'annuler", async () => {
    const { onClose } = renderModal();
    await uploadCsv(HOLDINGS_CSV, "PEA.csv");
    await waitFor(() => expect(screen.getByText("PEA.csv")).toBeInTheDocument());
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Retour/ }));
    expect(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("refuse un fichier sans lignes de données", async () => {
    renderModal();
    await uploadCsv("Nom;ISIN;Parts\n", "vide.csv");
    await waitFor(() => expect(screen.getByText("vide.csv")).toBeInTheDocument());
    fireEvent.click(
      screen.getByRole("button", { name: /Suivant : Mappage & Aperçu/ }),
    );
    expect(
      screen.getByText("Veuillez sélectionner un fichier CSV contenant des données."),
    ).toBeInTheDocument();
  });

  it("suggère un type de compte selon le nom du fichier", async () => {
    renderModal();
    await uploadCsv(HOLDINGS_CSV, "Gresham_Assurance_Vie.csv");
    await waitFor(() =>
      expect(screen.getByText("Gresham_Assurance_Vie.csv")).toBeInTheDocument(),
    );
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe(
      "SAVINGS",
    );

    const input = document.querySelector("#csv-file-input") as HTMLInputElement;
    const file = new File([HOLDINGS_CSV], "CTO_Bourse.csv", { type: "text/csv" });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    await waitFor(() =>
      expect(screen.getByText("CTO_Bourse.csv")).toBeInTheDocument(),
    );
    expect((screen.getAllByRole("combobox")[0] as HTMLSelectElement).value).toBe(
      "SECURITIES",
    );
  });
});
