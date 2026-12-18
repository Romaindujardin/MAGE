import type {
  HouseholdConfig,
  HouseholdPerson,
  SavingsPocket,
  SplitMode,
} from "../types";
import type { BudgetHouseholdState } from "../services/mageApi";
import { getAccentColorDef, getUserAccentColor } from "./theme";

const FALLBACK_COLORS = ["#3b82f6", "#ec4899", "#10b981", "#f59e0b", "#8b5cf6", "#06b6d4", "#f43f5e"];

export const slotNumber = (id?: string): number => {
  const match = /^person(\d+)$/.exec(String(id || ""));
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

export const makeMemberPerson = (
  id: string,
  username: string,
  displayName?: string,
  index = 0,
): HouseholdPerson => ({
  id,
  name: username,
  displayName: displayName || username,
  color:
    getAccentColorDef(getUserAccentColor(username)).hex ||
    FALLBACK_COLORS[index % FALLBACK_COLORS.length],
});

export const getHouseholdMembersList = (
  household?: HouseholdConfig | null,
): HouseholdPerson[] => {
  if (!household) return [];
  const base =
    Array.isArray(household.members) && household.members.length > 0
      ? household.members
      : [household.person1, household.person2].filter(
          (person): person is HouseholdPerson =>
            Boolean(person && person.id && person.name),
        );
  const seen = new Set<string>();
  const result: HouseholdPerson[] = [];
  for (const person of base) {
    if (!person || !person.id || seen.has(person.id)) continue;
    seen.add(person.id);
    result.push(person);
  }
  if (!household.enabled && result.length > 0) {
    // En solo, seul le membre principal participe aux calculs.
    const primary = result.find((person) => person.id === "person1") || result[0];
    return [primary];
  }
  return result;
};

export const getActiveMembers = (household?: HouseholdConfig | null): HouseholdPerson[] => {
  const members = getHouseholdMembersList(household);
  if (members.length > 0) return members;
  return [
    household?.person1 || { id: "person1", name: "Personne 1" },
    ...(household?.enabled === false
      ? []
      : [household?.person2 || { id: "person2", name: "Personne 2" }]),
  ];
};

export const findMember = (
  household: HouseholdConfig | null | undefined,
  personId?: string,
): HouseholdPerson | undefined => {
  if (!personId) return undefined;
  return getHouseholdMembersList(household).find((person) => person.id === personId);
};

export const getMemberLabel = (person?: HouseholdPerson | null): string =>
  person?.displayName || person?.name || "";

export const buildHouseholdConfigFromState = (
  state: BudgetHouseholdState | null | undefined,
  currentUser: string,
  splitModeFallback: SplitMode = "proportional",
): HouseholdConfig => {
  const profile = currentUser || "Romain";
  if (state?.household) {
    const h = state.household;
    const sorted = [...(h.members || [])].sort(
      (a, b) => slotNumber(a.slotId) - slotNumber(b.slotId),
    );
    const members: HouseholdPerson[] = sorted
      .filter((member) => Boolean(member?.username))
      .map((member, index) =>
        makeMemberPerson(
          member.slotId || `person${index + 1}`,
          member.username,
          member.displayName,
          index,
        ),
      );
    const p1 = members[0] || makeMemberPerson("person1", profile, profile, 0);
    const p2 =
      members[1] || makeMemberPerson("person2", "Personne 2", "Personne 2", 1);
    return {
      enabled: true,
      mode: h.mode === "family" ? "family" : "couple",
      householdId: h.id,
      members,
      person1: p1,
      person2: p2,
      splitMode: splitModeFallback || "proportional",
    };
  }
  return buildSoloHouseholdConfig(profile, splitModeFallback);
};

export const buildSoloHouseholdConfig = (
  currentUser: string,
  splitModeFallback: SplitMode = "proportional",
): HouseholdConfig => {
  const profile = currentUser || "Romain";
  const p1 = makeMemberPerson("person1", profile, profile, 0);
  const p2 = makeMemberPerson("person2", "Personne 2", "Personne 2", 1);
  return {
    enabled: false,
    mode: "solo",
    members: [p1],
    person1: p1,
    person2: p2,
    splitMode: splitModeFallback || "proportional",
  };
};

export const isFixedSplitMethod = (method?: string): boolean =>
  method === "custom" || method === "fixed";

export const splitTargetFromMethod = (method?: string): string | null => {
  const raw = String(method || "");
  if (!raw.startsWith("100_")) return null;
  const target = raw.slice(4);
  return target && target !== "shared" ? target : null;
};

export const splitMethodLabel = (method?: string, members?: HouseholdPerson[]): string => {
  const target = splitTargetFromMethod(method);
  if (target) {
    const member = members?.find((m) => m.id === target);
    return `100 % ${getMemberLabel(member) || target}`;
  }
  if (isFixedSplitMethod(method)) return "Montants fixes";
  if (method === "proportional") return "Prorata";
  if (method === "50_50") return "Part égale";
  return method || "Part égale";
};

export const normalizeSplitMethod = (
  method: string | undefined,
  members: HouseholdPerson[],
  fallback = "50_50",
): string => {
  const raw = String(method || "").trim();
  if (!raw) return fallback;
  const target = splitTargetFromMethod(raw);
  if (target) {
    return members.some((m) => m.id === target) ? raw : fallback;
  }
  if (raw === "50_50" || raw === "proportional" || isFixedSplitMethod(raw)) {
    return raw;
  }
  return fallback;
};

export const getPocketMemberAmounts = (
  pocket: Pick<
    SavingsPocket,
    "ownership" | "memberAmounts" | "person1Amount" | "person2Amount" | "splitMethod"
  >,
  members: HouseholdPerson[],
): Record<string, number> => {
  const result: Record<string, number> = {};
  const explicit = pocket.memberAmounts || {};
  for (const member of members) {
    const fromMap = Number(explicit[member.id]);
    if (Number.isFinite(fromMap) && explicit[member.id] != null) {
      result[member.id] = fromMap;
      continue;
    }
    if (member.id === "person1" && pocket.person1Amount != null) {
      result[member.id] = Number(pocket.person1Amount) || 0;
    } else if (member.id === "person2" && pocket.person2Amount != null) {
      result[member.id] = Number(pocket.person2Amount) || 0;
    } else {
      result[member.id] = 0;
    }
  }
  // Conserver d'éventuelles valeurs de membres absents (départ) sans les utiliser.
  return result;
};

export const sumRecord = (record: Record<string, number> | undefined): number => {
  if (!record) return 0;
  return Object.values(record).reduce(
    (sum, value) => sum + (Number.isFinite(Number(value)) ? Number(value) : 0),
    0,
  );
};

export const getSplitTarget = (
  method: string | undefined,
  members: HouseholdPerson[],
): string | null => {
  const target = splitTargetFromMethod(method);
  if (!target) return null;
  return members.some((m) => m.id === target) ? target : null;
};
