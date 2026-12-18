import { beforeEach, describe, expect, it } from "vitest";
import {
  applyBudgetHouseholdState,
  clearHouseholdLocalCache,
  getBudgetHouseholdScopeHeaders,
  getBudgetStorageScope,
} from "../../../src/utils/budgetHousehold";

const stateWithHousehold = (id: string) => ({
  household: {
    id,
    name: "Foyer",
    mode: "couple",
    owner: "Romain",
    myRole: "owner",
    members: [],
    invitations: [],
  },
  invitations: [],
  accounts: [],
});

describe("budgetHousehold — caches locaux et scope serveur", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("nettoie les caches du foyer quand le compte le quitte", () => {
    applyBudgetHouseholdState("Romain", stateWithHousehold("hh-1") as any);
    localStorage.setItem("savings_strategy_household_hh-1", "{}");
    localStorage.setItem("mage_tricount_expenses_household_hh-1", "[]");
    localStorage.setItem("savings_strategy_Romain", "{\"solo\":true}");
    expect(getBudgetStorageScope("Romain")).toBe("household_hh-1");
    expect(getBudgetHouseholdScopeHeaders("Romain")).toEqual({
      "X-Mage-Budget-Household": "hh-1",
    });

    applyBudgetHouseholdState("Romain", null);
    expect(getBudgetStorageScope("Romain")).toBe("Romain");
    expect(localStorage.getItem("savings_strategy_household_hh-1")).toBeNull();
    expect(
      localStorage.getItem("mage_tricount_expenses_household_hh-1"),
    ).toBeNull();
    expect(localStorage.getItem("savings_strategy_Romain")).not.toBeNull();
    expect(getBudgetHouseholdScopeHeaders("Romain")).toEqual({});
  });

  it("efface un cache de foyer périmé à l'entrée dans le foyer", () => {
    localStorage.setItem("savings_strategy_household_hh-2", "stale");
    applyBudgetHouseholdState("Sophie", stateWithHousehold("hh-2") as any);
    expect(localStorage.getItem("savings_strategy_household_hh-2")).toBeNull();
    clearHouseholdLocalCache("hh-2");
    expect(getBudgetStorageScope("Sophie")).toBe("household_hh-2");
  });
});
