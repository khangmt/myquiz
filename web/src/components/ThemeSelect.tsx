import { useTranslation } from "react-i18next";
import { THEMES } from "../game/avatars";
import { useThemePreference } from "../theme/preference";

/** The site's look: cute, anime or thủy mặc ink wash. Hosts' new games start in it too. */
export function ThemeSelect() {
  const { t } = useTranslation();
  const [theme, setTheme] = useThemePreference();
  return (
    <label className="text-sm text-slate-600">
      <span className="sr-only">{t("game.theme.label")}</span>
      <select
        aria-label={t("game.theme.label")}
        className="rounded border border-slate-300 bg-white px-1 py-0.5"
        value={theme}
        onChange={(e) => setTheme(e.target.value as (typeof THEMES)[number])}
      >
        {THEMES.map((th) => (
          <option key={th} value={th}>
            {t(`game.theme.${th}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
