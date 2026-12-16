import React from "react";

type MageLogoVariant = "hero" | "medium" | "small";

const LOGO_SRC: Record<MageLogoVariant, string> = {
  hero: "/mage-entier.svg",
  medium: "/mage-tete.svg",
  small: "/mage-chapeau.svg",
};

const LOGO_RATIO: Record<MageLogoVariant, number> = {
  hero: 46 / 59,
  medium: 34 / 53,
  small: 34 / 21,
};

interface MageLogoProps {
  variant: MageLogoVariant;
  height: number;
  className?: string;
}

/** Pixel-art mascot: full wizard for large slots, head for medium, hat for small. */
export const MageLogo: React.FC<MageLogoProps> = ({
  variant,
  height,
  className = "",
}) => (
  <img
    src={LOGO_SRC[variant]}
    alt=""
    aria-hidden="true"
    height={height}
    width={Math.round(height * LOGO_RATIO[variant])}
    className={`flex-shrink-0 select-none ${className}`}
    style={{ height, width: "auto" }}
    draggable={false}
  />
);

interface MageWordmarkProps {
  className?: string;
}

/** MAGE wordmark with the final E in the app gold color. */
export const MageWordmark: React.FC<MageWordmarkProps> = ({
  className = "",
}) => (
  <span
    className={className}
    title="Make Assets Grow Efficiently"
    aria-label="MAGE"
  >
    <span className="text-[#f5f5f5]">MAG</span>
    <span className="text-[#c8a55e]">E</span>
  </span>
);
