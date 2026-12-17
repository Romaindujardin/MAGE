import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  FxWarning,
  Input,
  Modal,
  SectionHeader,
  Select,
  Spinner,
  StatRow,
  SuccessBanner,
  Textarea,
  accountTypeLabel,
  cn,
  confidenceLabel,
  connectionStatusLabel,
  formatDate,
  formatEur,
  formatPercent,
  propertyTypeLabel,
  todayInput,
} from "../../../src/components/patrimoine/shared";

describe("utilitaires partagés patrimoine", () => {
  it("cn joint les classes définies", () => {
    expect(cn("a", false, null, "b", undefined)).toBe("a b");
  });

  it("formate les montants, pourcentages et dates avec des valeurs de repli", () => {
    expect(formatEur(1234.5)).toMatch(/1\s?234,50\s?€/);
    expect(formatEur(undefined)).toBe("—");
    expect(formatEur(null, { fallback: "N/D" })).toBe("N/D");
    expect(formatPercent(12.345, 1)).toMatch(/12,3\s?%/);
    expect(formatPercent(undefined)).toBe("—");
    expect(formatDate("2026-02-03")).toContain("2026");
    expect(formatDate(null)).toBe("—");
    expect(formatDate("date-invalide")).toBe("date-invalide");
  });

  it("todayInput renvoie une date ISO au format AAAA-MM-JJ", () => {
    expect(todayInput()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("expose les tables de libellés", () => {
    expect(accountTypeLabel.PEA).toBe("PEA");
    expect(accountTypeLabel.LOAN).toBe("Prêt");
    expect(connectionStatusLabel.expired).toBe("À reconnecter");
    expect(confidenceLabel.HIGH).toBe("Élevée");
    expect(propertyTypeLabel.APARTMENT).toBe("Appartement");
  });
});

describe("composants UI partagés", () => {
  it("Card transmet le clic et la classe", () => {
    const onClick = vi.fn();
    render(
      <Card onClick={onClick} className="ma-carte">
        Contenu
      </Card>,
    );
    fireEvent.click(screen.getByText("Contenu"));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Contenu")).toHaveClass("ma-carte");
  });

  it("SectionHeader affiche titre, sous-titre et action", () => {
    render(
      <SectionHeader
        title="Mes comptes"
        subtitle="Détail"
        action={<button type="button">Action</button>}
      />,
    );
    expect(screen.getByRole("heading", { name: "Mes comptes" })).toBeInTheDocument();
    expect(screen.getByText("Détail")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
  });

  it("Button gère les variantes, tailles, chargement et clic", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" size="sm" onClick={onClick}>
        Enregistrer
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Enregistrer" });
    expect(button).toHaveClass("bg-[#c8a55e]");
    expect(button).toHaveClass("text-xs");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button variant="danger" loading onClick={onClick}>
        Enregistrer
      </Button>,
    );
    const loadingButton = screen.getByRole("button", { name: "Enregistrer" });
    expect(loadingButton).toBeDisabled();
    expect(loadingButton).toHaveClass("text-[#ef4444]");
    expect(loadingButton.querySelector("svg")).not.toBeNull();
  });

  it("Input, Select, Textarea et Field relient label et contrôle", () => {
    render(
      <Field label="Nom du compte" hint="Visible dans le patrimoine" required>
        <Input placeholder="Livret A" />
      </Field>,
    );
    expect(screen.getByText("Nom du compte")).toBeInTheDocument();
    expect(screen.getByText("*")).toBeInTheDocument();
    expect(screen.getByText("Visible dans le patrimoine")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Livret A")).toBeInTheDocument();

    const { rerender } = render(
      <Select aria-label="Type">
        <option value="a">A</option>
      </Select>,
    );
    expect(screen.getByLabelText("Type")).toBeInTheDocument();

    rerender(<Textarea aria-label="Note" />);
    expect(screen.getByLabelText("Note")).toBeInTheDocument();
  });

  it("Badge applique les tons", () => {
    render(<Badge tone="green">Actif</Badge>);
    expect(screen.getByText("Actif")).toHaveClass("text-[#34d399]");
  });

  it("Spinner affiche un libellé personnalisé ou par défaut", () => {
    const { rerender } = render(<Spinner />);
    expect(screen.getByText("Chargement…")).toBeInTheDocument();
    rerender(<Spinner label="Calcul en cours" />);
    expect(screen.getByText("Calcul en cours")).toBeInTheDocument();
  });

  it("EmptyState affiche icône, description et action", () => {
    render(
      <EmptyState
        icon={<span>Icône</span>}
        title="Aucun compte"
        description="Ajoutez votre premier compte."
        action={<button type="button">Ajouter</button>}
      />,
    );
    expect(screen.getByText("Icône")).toBeInTheDocument();
    expect(screen.getByText("Aucun compte")).toBeInTheDocument();
    expect(screen.getByText("Ajoutez votre premier compte.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ajouter" })).toBeInTheDocument();
  });

  it("ErrorBanner et SuccessBanner affichent leur message et ferment", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <ErrorBanner message="Erreur réseau" onClose={onClose} />,
    );
    expect(screen.getByText("Erreur réseau")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<SuccessBanner message="Sauvegardé" />);
    expect(screen.getByText("Sauvegardé")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("FxWarning ne s'affiche que si des devises manquent", () => {
    const { rerender } = render(<FxWarning currencies={[]} />);
    expect(screen.queryByText(/Taux de change indisponible/)).toBeNull();

    rerender(<FxWarning currencies={["CHF", "GBP"]} />);
    expect(screen.getByText("Taux de change indisponible pour CHF, GBP")).toBeInTheDocument();
    expect(screen.getByText(/parité/)).toBeInTheDocument();

    rerender(<FxWarning currencies={null} />);
    expect(screen.queryByText(/Taux de change indisponible/)).toBeNull();
  });

  it("Modal s'ouvre, se ferme par bouton, Échap et clic extérieur non requis", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal open={false} title="Titre" onClose={onClose}>
        Corps
      </Modal>,
    );
    expect(screen.queryByText("Corps")).toBeNull();

    rerender(
      <Modal
        open
        title="Titre"
        onClose={onClose}
        footer={<button type="button">Valider</button>}
      >
        Corps
      </Modal>,
    );
    expect(screen.getByText("Titre")).toBeInTheDocument();
    expect(screen.getByText("Corps")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Valider" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Fermer" }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("StatRow affiche valeur, indice et emphase", () => {
    render(
      <StatRow label="Total" value="10 000 €" hint="brut" emphasis />,
    );
    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(screen.getByText(/10 000/)).toHaveClass("text-[#d4b56e]");
    expect(screen.getByText("brut")).toBeInTheDocument();
  });
});
