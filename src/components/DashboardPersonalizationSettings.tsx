import React from "react";
import { LayoutGrid, RotateCcw } from "lucide-react";
import {
  DASHBOARD_SECTION_GROUPS,
  DASHBOARD_SECTIONS,
  type DashboardSectionId,
  type DashboardSectionVisibility,
} from "../utils/dashboardSections";

interface DashboardPersonalizationSettingsProps {
  visibility: DashboardSectionVisibility;
  onChange: (sectionId: DashboardSectionId, visible: boolean) => void;
  onShowAll: () => void;
}

const DashboardPersonalizationSettings: React.FC<
  DashboardPersonalizationSettingsProps
> = ({ visibility, onChange, onShowAll }) => {
  const visibleCount = DASHBOARD_SECTIONS.filter(
    (section) => visibility[section.id],
  ).length;
  const allVisible = visibleCount === DASHBOARD_SECTIONS.length;

  return (
    <div className="mb-8 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[#111111] p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#c8a55e]/10 text-[#c8a55e]">
            <LayoutGrid className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#f5f5f5]">
              Personnalisation de la page d'accueil
            </h2>
            <p className="mt-0.5 text-xs text-[#8a8a8a]">
              Choisissez les blocs visibles sur votre page Synthèse. Cliquez
              sur Sauvegarder pour appliquer vos choix.
            </p>
            <p className="mt-1 text-xs text-[#c8a55e]">
              {visibleCount} bloc(s) affiché(s) sur {DASHBOARD_SECTIONS.length}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onShowAll}
          disabled={allVisible}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] px-3 py-2 text-xs font-medium text-[#8a8a8a] transition-colors hover:border-[#c8a55e]/40 hover:text-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Tout afficher
        </button>
      </div>

      <div className="mt-5 space-y-5">
        {DASHBOARD_SECTION_GROUPS.map((group) => (
          <fieldset key={group.id}>
            <legend className="mb-0.5 text-sm font-semibold text-[#f5f5f5]">
              {group.label}
            </legend>
            <p className="mb-3 text-xs text-[#555555]">{group.description}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DASHBOARD_SECTIONS.filter(
                (section) => section.group === group.id,
              ).map((section) => {
                const visible = visibility[section.id];
                return (
                  <label
                    key={section.id}
                    className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-[rgba(255,255,255,0.06)] bg-[rgba(255,255,255,0.02)] p-3 transition-colors hover:border-[rgba(200,165,94,0.35)]"
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[#f5f5f5]">
                        {section.label}
                      </span>
                      <span className="mt-0.5 block text-xs text-[#8a8a8a]">
                        {section.description}
                      </span>
                    </span>
                    <span className="relative mt-0.5 inline-flex shrink-0">
                      <input
                        type="checkbox"
                        checked={visible}
                        onChange={(event) =>
                          onChange(section.id, event.target.checked)
                        }
                        className="peer absolute inset-0 z-10 cursor-pointer opacity-0"
                      />
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-5 w-9 items-center rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#c8a55e] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[#111111] ${
                          visible ? "bg-[#c8a55e]" : "bg-[#2a2a2a]"
                        }`}
                      >
                        <span
                          className={`h-4 w-4 rounded-full bg-[#0a0a0a] shadow transition-transform ${
                            visible ? "translate-x-[18px]" : "translate-x-0.5"
                          }`}
                        />
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
};

export default DashboardPersonalizationSettings;
