import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACCENT_COLORS,
  DEFAULT_ACCENT_COLOR,
  applyUserTheme,
  getAccentColorDef,
  getPersonTheme,
  getUserAccentColor,
} from "../../../src/utils/theme";

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("style");
  vi.restoreAllMocks();
});

describe("theme", () => {
  it("expose une palette complète de couleurs d'accent", () => {
    expect(ACCENT_COLORS.length).toBeGreaterThanOrEqual(6);
    expect(new Set(ACCENT_COLORS.map((c) => c.id)).size).toBe(
      ACCENT_COLORS.length,
    );
    for (const color of ACCENT_COLORS) {
      expect(color.hex).toMatch(/^#[0-9a-f]{6}$/i);
      expect(Object.keys(color.rgb)).toHaveLength(11);
      for (const value of Object.values(color.rgb)) {
        expect(value).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
      }
    }
  });

  it("retrouve une couleur par identifiant ou par code hexadécimal", () => {
    expect(getAccentColorDef("emerald").hex).toBe("#10b981");
    expect(getAccentColorDef("EMERALD").id).toBe("emerald");
    expect(getAccentColorDef("#3B82F6").id).toBe("blue");
    expect(getAccentColorDef(undefined)).toBe(
      ACCENT_COLORS.find((c) => c.id === DEFAULT_ACCENT_COLOR),
    );
    expect(getAccentColorDef("inconnu")).toBe(ACCENT_COLORS[0]);
  });

  it("convertit une couleur hexadécimale personnalisée", () => {
    const custom = getAccentColorDef("#112233");
    expect(custom.id).toBe("custom");
    expect(custom.name).toBe("Personnalisé");
    expect(custom.hex).toBe("#112233");
    expect(custom.rgb[500]).toBe("17 34 51");
    expect(custom.rgb[50]).toBe("17 34 51");

    const partial = getAccentColorDef("#ff");
    expect(partial.rgb[500]).toBe("255 130 246");
  });

  it("détermine la couleur d'accent d'un utilisateur", () => {
    expect(getUserAccentColor("")).toBe(DEFAULT_ACCENT_COLOR);
    expect(getUserAccentColor("Romain")).toBe("blue");
    expect(getUserAccentColor("Sophie")).toBe("emerald");
    expect(getUserAccentColor("SOPHIE")).toBe("emerald");
  });

  it("lit la couleur d'accent stockée et tolère un JSON corrompu", () => {
    localStorage.setItem(
      "user_settings_Romain",
      JSON.stringify({ accentColor: "rose" }),
    );
    expect(getUserAccentColor("Romain")).toBe("rose");

    localStorage.setItem("user_settings_Romain", "{invalide");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(getUserAccentColor("Romain")).toBe("blue");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("applique les variables CSS de la couleur choisie", () => {
    applyUserTheme("emerald");
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--color-primary-hex")).toBe("#10b981");
    expect(root.style.getPropertyValue("--color-primary-500")).toBe("16 185 129");
    expect(root.style.getPropertyValue("--color-primary-950")).toBe("2 44 34");

    applyUserTheme("#102030");
    expect(root.style.getPropertyValue("--color-primary-hex")).toBe("#102030");
    expect(root.style.getPropertyValue("--color-primary-100")).toBe("16 32 48");
  });

  it("génère les styles de thème d'une personne", () => {
    const theme = getPersonTheme("rose", "Sophie");
    expect(theme.id).toBe("rose");
    expect(theme.name).toBe("Sophie");
    expect(theme.hex).toBe("#f43f5e");
    expect(theme.rgb500).toBe("244 63 94");
    expect(theme.cardStyle).toMatchObject({
      backgroundColor: "rgba(244, 63, 94, 0.07)",
      borderColor: "rgba(244, 63, 94, 0.35)",
    });
    expect(theme.badgeStyle).toMatchObject({
      backgroundColor: "rgba(244, 63, 94, 0.15)",
      color: "#f43f5e",
    });
    expect(theme.textStyle).toEqual({ color: "#f43f5e" });
    expect(theme.dotStyle).toEqual({ backgroundColor: "#f43f5e" });
    expect(theme.barStyle).toEqual({ backgroundColor: "#f43f5e" });
    expect(theme.tabActiveStyle).toEqual({
      color: "#f43f5e",
      borderColor: "#f43f5e",
    });
  });

  it("utilise un nom par défaut pour le thème d'une personne", () => {
    expect(getPersonTheme("blue").name).toBe("Personne");
  });
});
