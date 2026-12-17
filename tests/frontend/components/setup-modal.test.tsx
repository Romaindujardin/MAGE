import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SetupModal from "../../../src/components/SetupModal";

const { useUserMock } = vi.hoisted(() => ({ useUserMock: vi.fn() }));

vi.mock("../../../src/contexts/UserContext", () => ({
  useUser: useUserMock,
}));

const makeUser = (overrides: Record<string, unknown> = {}) => ({
  setupRequired: true,
  setupCodeRequired: true,
  completeSetup: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

const renderModal = (overrides: Record<string, unknown> = {}) => {
  const user = makeUser(overrides);
  useUserMock.mockReturnValue(user);
  const result = render(<SetupModal />);
  return { ...result, user };
};

const fillForm = ({
  displayName = "Camille Martin",
  username = "camille",
  password = "Sup3r-Solide!",
  confirm = "Sup3r-Solide!",
  code = "code-installation",
}: {
  displayName?: string;
  username?: string;
  password?: string;
  confirm?: string;
  code?: string;
} = {}) => {
  fireEvent.change(screen.getByLabelText("Nom affiché"), {
    target: { value: displayName },
  });
  fireEvent.change(screen.getByLabelText("Identifiant de connexion"), {
    target: { value: username },
  });
  fireEvent.change(screen.getByLabelText("Code d'installation"), {
    target: { value: code },
  });
  fireEvent.change(screen.getByLabelText("Mot de passe"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByLabelText("Confirmer le mot de passe"), {
    target: { value: confirm },
  });
};

describe("SetupModal", () => {
  beforeEach(() => {
    useUserMock.mockReset();
  });

  it("ne rend rien si l'initialisation est déjà terminée", () => {
    const { container } = renderModal({ setupRequired: false });
    expect(container).toBeEmptyDOMElement();
  });

  it("affiche le formulaire du compte administrateur et le code d'installation", () => {
    renderModal();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Configurer l'instance" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Compte administrateur" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Nom affiché")).toBeInTheDocument();
    expect(screen.getByLabelText("Identifiant de connexion")).toBeInTheDocument();
    expect(screen.getByLabelText("Code d'installation")).toBeInTheDocument();
    expect(screen.getByLabelText("Mot de passe")).toHaveAttribute(
      "type",
      "password",
    );
    expect(
      screen.getByLabelText("Confirmer le mot de passe"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    ).toBeDisabled();
  });

  it("masque le code d'installation si le serveur ne le demande pas", () => {
    renderModal({ setupCodeRequired: false });
    expect(screen.queryByLabelText("Code d'installation")).toBeNull();
  });

  it("exige des mots de passe identiques d'au moins 8 caractères", () => {
    renderModal();
    fillForm({ password: "court", confirm: "court" });
    expect(
      screen.queryByText("Les mots de passe ne correspondent pas."),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    ).toBeDisabled();

    fillForm({ password: "Sup3r-Solide!", confirm: "Autre-chose" });
    expect(
      screen.getByText("Les mots de passe ne correspondent pas."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    ).toBeDisabled();

    fillForm({ password: "Sup3r-Solide!", confirm: "Sup3r-Solide!" });
    expect(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    ).toBeEnabled();
  });

  it("signale un identifiant invalide", () => {
    renderModal();
    fillForm({ username: "nom avec espaces" });
    expect(
      screen.getByText(
        "Lettres, chiffres, tiret et souligné uniquement (64 caractères max).",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    ).toBeDisabled();
  });

  it("envoie les réglages du compte administrateur", async () => {
    const { user } = renderModal();
    fillForm();
    fireEvent.click(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    );
    await waitFor(() =>
      expect(user.completeSetup).toHaveBeenCalledWith({
        displayName: "Camille Martin",
        username: "camille",
        password: "Sup3r-Solide!",
        setupCode: "code-installation",
      }),
    );
  });

  it("affiche l'erreur renvoyée par le serveur", async () => {
    const { user } = renderModal();
    user.completeSetup.mockRejectedValueOnce(new Error("Code d'installation invalide."));
    fillForm();
    fireEvent.click(
      screen.getByRole("button", { name: "Créer le compte administrateur" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Code d'installation invalide.",
    );
  });
});
