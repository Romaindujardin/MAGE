import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import NFTCard from "../../../src/components/NFTCard";
import type { WalletAsset } from "../../../src/types";

const makeNft = (overrides: Partial<WalletAsset> = {}): WalletAsset => ({
  symbol: "MAGE",
  name: "Mage #42",
  balance: 150,
  decimals: 2,
  blockchain: "ethereum",
  value: 1234.5,
  logo: "https://example.test/nft.png",
  nftData: {
    collection: "Mages",
    permalink: "https://opensea.io/assets/mage/42",
    traits: [],
  },
  ...overrides,
});

describe("NFTCard", () => {
  it("affiche le nom, la collection, la blockchain et la valeur", () => {
    render(<NFTCard nft={makeNft()} />);
    expect(screen.getByRole("heading", { name: "Mage #42" })).toBeInTheDocument();
    expect(screen.getByText("Mages")).toBeInTheDocument();
    expect(screen.getByText("Ethereum")).toBeInTheDocument();
    expect(screen.getByText(/1\s?234,50\s?€/)).toBeInTheDocument();
    expect(screen.getByText("1.5000 NFT")).toBeInTheDocument();
  });

  it("affiche une image de secours quand le logo est absent", () => {
    render(<NFTCard nft={makeNft({ logo: undefined })} />);
    expect(screen.getByAltText("Mage #42")).toHaveAttribute(
      "src",
      "/placeholder-nft.svg",
    );
  });

  it("remplace l'image par le placeholder en cas d'erreur de chargement", () => {
    render(<NFTCard nft={makeNft()} />);
    const image = screen.getByAltText("Mage #42");
    fireEvent.error(image);
    expect(image).toHaveAttribute("src", "/placeholder-nft.svg");
  });

  it("traduit les blockchains connues et conserve les inconnues", () => {
    const { rerender } = render(
      <NFTCard nft={makeNft({ blockchain: "BSC" })} />,
    );
    expect(screen.getByText("Binance Smart Chain")).toBeInTheDocument();

    rerender(<NFTCard nft={makeNft({ blockchain: "solana" })} />);
    expect(screen.getByText("solana")).toBeInTheDocument();
  });

  it("gère un solde sans décimales et une valeur absente", () => {
    render(
      <NFTCard
        nft={makeNft({ decimals: 0, balance: 5, value: undefined })}
      />,
    );
    expect(screen.getByText("5 NFT")).toBeInTheDocument();
    expect(screen.getByText(/0,00\s?€/)).toBeInTheDocument();
  });

  it("ouvre le lien OpenSea dans un nouvel onglet sécurisé", () => {
    render(<NFTCard nft={makeNft()} />);
    const link = screen.getByRole("link", { name: "OpenSea" });
    expect(link).toHaveAttribute(
      "href",
      "https://opensea.io/assets/mage/42",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("n'affiche pas de lien OpenSea sans permalink", () => {
    render(
      <NFTCard
        nft={makeNft({
          nftData: { collection: "Mages", permalink: "", traits: [] },
        })}
      />,
    );
    expect(screen.queryByRole("link", { name: "OpenSea" })).toBeNull();
  });

  it("appelle onToggleVisibility et affiche le bon libellé", () => {
    const onToggleVisibility = vi.fn();
    const { rerender } = render(
      <NFTCard nft={makeNft()} onToggleVisibility={onToggleVisibility} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Masquer" }));
    expect(onToggleVisibility).toHaveBeenCalledTimes(1);

    rerender(
      <NFTCard
        nft={makeNft({ isHidden: true })}
        onToggleVisibility={onToggleVisibility}
      />,
    );
    expect(screen.getByRole("button", { name: "Afficher" })).toBeInTheDocument();
  });

  it("masque le bouton de visibilité si aucun callback n'est fourni", () => {
    render(<NFTCard nft={makeNft()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("n'affiche pas de collection sans nftData", () => {
    render(<NFTCard nft={makeNft({ nftData: undefined })} />);
    expect(screen.queryByText("Mages")).toBeNull();
  });
});
