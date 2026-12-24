import { useEffect } from "react";
import { useTranslation } from "react-i18next";

/** /skills: opens the skill workshop, a page of its own outside this app (web/public/skills). */
export function SkillWorkshop() {
  const { t } = useTranslation();
  useEffect(() => window.location.replace(`/skills/index.html${window.location.hash}`), []);
  return <p className="p-8 text-center text-slate-500">{t("common.loading")}</p>;
}
