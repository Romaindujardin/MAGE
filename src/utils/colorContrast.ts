// Choisit une couleur de texte lisible sur un fond coloré (boutons, pastilles).
// Un fond clair (doré, ambre, jaune) reçoit un texte sombre ; un fond sombre
// reçoit un texte blanc. La luminance relative suit la formule WCAG.

const DARK_TEXT = "#0a0a0a";
const LIGHT_TEXT = "#ffffff";

const parseHex = (hex: string): [number, number, number] | null => {
  const clean = String(hex || "").trim().replace("#", "");
  const normalized =
    clean.length === 3
      ? clean
          .split("")
          .map((char) => char + char)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return null;
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
};

const channelLuminance = (value: number): number => {
  const ratio = value / 255;
  return ratio <= 0.03928
    ? ratio / 12.92
    : Math.pow((ratio + 0.055) / 1.055, 2.4);
};

export const getRelativeLuminance = (hex: string): number => {
  const rgb = parseHex(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(channelLuminance);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * Retourne la couleur de texte (sombre ou blanche) qui offre le meilleur
 * contraste WCAG sur le fond fourni.
 */
export const getReadableTextColor = (hex: string): string => {
  const rgb = parseHex(hex);
  if (!rgb) return LIGHT_TEXT;
  const luminance = getRelativeLuminance(hex);
  return luminance > 0.179 ? DARK_TEXT : LIGHT_TEXT;
};
