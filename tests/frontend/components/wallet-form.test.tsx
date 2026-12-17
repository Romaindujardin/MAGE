import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import WalletForm from "../../../src/components/WalletForm";
import type { Wallet } from "../../../src/types";

const { createWalletMock } = vi.hoisted(() => ({
  createWalletMock: vi.fn(),
}));

vi.mock("../../../src/utils/blockchainService", () => ({
  isValidAddress: (address: string) => /^0x[a-fA-F0-9]{40}$/.test(address),
  createWallet: createWalletMock,
}));

const VALID_ADDRESS = "0x742d35Cc6493C0532a588d0e51D7AC44e0E2b48F";

const makeWallet = (overrides: Partial<Wallet> = {}): Wallet => ({
  id: "w-1",
  name: "Ledger",
  address: VALID_ADDRESS,
  walletType: "ledger",
  blockchains: ["ethereum"],
  assets: [],
  nfts: [],
  totalValue: 0,
  lastUpdated: "2026-01-01T00:00:00.000Z",
  addedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

const createdWallet: Wallet = makeWallet({ id: "w-new", name: "Principal" });

describe("WalletForm", () => {
  beforeEach(() => {
    createWalletMock.mockReset();
  });

  it("affiche le formulaire de création avec les champs par défaut", () => {
    render(<WalletForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "Ajouter un Portefeuille" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du portefeuille/)).toHaveValue("");
    expect(screen.getByLabelText("Type de wallet")).toHaveValue("neutral");
    expect(screen.getByLabelText(/Adresse du portefeuille/)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  });

  it("exige un nom et une adresse", async () => {
    const onSubmit = vi.fn();
    render(<WalletForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByText("Le nom du wallet est requis")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Principal" },
    });
    expect(screen.queryByText("Le nom du wallet est requis")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByText("L'adresse du wallet est requise")).toBeInTheDocument();
  });

  it("refuse une adresse invalide", () => {
    render(<WalletForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Principal" },
    });
    fireEvent.change(screen.getByLabelText(/Adresse du portefeuille/), {
      target: { value: "0x123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(
      screen.getByText(/Adresse de wallet invalide/),
    ).toBeInTheDocument();
    expect(createWalletMock).not.toHaveBeenCalled();
  });

  it("crée un wallet valide et transmet le résultat", async () => {
    createWalletMock.mockResolvedValue(createdWallet);
    const onSubmit = vi.fn();
    render(<WalletForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "  Principal  " },
    });
    fireEvent.change(screen.getByLabelText("Type de wallet"), {
      target: { value: "metamask" },
    });
    fireEvent.change(screen.getByLabelText(/Adresse du portefeuille/), {
      target: { value: VALID_ADDRESS },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(createdWallet));
    expect(createWalletMock).toHaveBeenCalledWith(
      "Principal",
      VALID_ADDRESS,
      "metamask",
    );
  });

  it("affiche l'erreur renvoyée par la création", async () => {
    createWalletMock.mockRejectedValue(new Error("Scan impossible"));
    render(<WalletForm onSubmit={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Principal" },
    });
    fireEvent.change(screen.getByLabelText(/Adresse du portefeuille/), {
      target: { value: VALID_ADDRESS },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(await screen.findByText("Scan impossible")).toBeInTheDocument();
  });

  it("désactive les contrôles pendant la création", async () => {
    let resolveCreate: (wallet: Wallet) => void = () => {};
    createWalletMock.mockReturnValue(
      new Promise<Wallet>((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const onSubmit = vi.fn();
    render(<WalletForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Principal" },
    });
    fireEvent.change(screen.getByLabelText(/Adresse du portefeuille/), {
      target: { value: VALID_ADDRESS },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    expect(screen.getByText("Chargement...")).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du portefeuille/)).toBeDisabled();
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();

    resolveCreate(createdWallet);
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
  });

  it("masque l'adresse pour un wallet Binance et ne la valide pas", async () => {
    const binanceWallet = makeWallet({
      id: "w-binance",
      name: "Binance",
      address: "",
      walletType: "binance",
    });
    createWalletMock.mockResolvedValue(binanceWallet);
    const onSubmit = vi.fn();
    render(<WalletForm onSubmit={onSubmit} onCancel={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Type de wallet"), {
      target: { value: "binance" },
    });
    expect(screen.queryByLabelText(/Adresse du portefeuille/)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Binance" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ajouter" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(binanceWallet));
    expect(createWalletMock).toHaveBeenCalledWith("Binance", "", "binance");
  });

  it("pré-remplit le formulaire en mode édition et met à jour sans rescanner", async () => {
    const wallet = makeWallet();
    const onSubmit = vi.fn();
    render(<WalletForm wallet={wallet} onSubmit={onSubmit} onCancel={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "Modifier un Portefeuille" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Nom du portefeuille/)).toHaveValue("Ledger");
    expect(screen.getByLabelText("Type de wallet")).toHaveValue("ledger");

    fireEvent.change(screen.getByLabelText(/Nom du portefeuille/), {
      target: { value: "Ledger principal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        ...wallet,
        name: "Ledger principal",
      }),
    );
    expect(createWalletMock).not.toHaveBeenCalled();
  });

  it("appelle onCancel depuis le bouton Annuler et la croix", () => {
    const onCancel = vi.fn();
    render(<WalletForm onSubmit={vi.fn()} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    const headerClose = document.querySelector(
      "button.p-2",
    ) as HTMLButtonElement;
    fireEvent.click(headerClose);
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
