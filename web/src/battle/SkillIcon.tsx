// A skill as a small square: its game icon (sent with a published skill, else /battle-art/skill-icons/<id>.png)
// framed in its element's colour, with the level as stars. The full name, type, MP and effect show on tap.
import { useState } from "react";
import { useTranslation } from "react-i18next";

export type SkillInfo = { id: string; name: string; type: string; elements: string[]; effect: string; effect_vi?: string; tiers_en?: string[]; tiers_vi?: string[]; price: number; mp?: number | null; cd?: number | null; icon?: string | null };

/** The tier (0–3) a skill level reaches: Lv 1–2 T1, 3–5 T2, 6–9 T3, 10 T4. */
export const tierOf = (lv: number) => (lv >= 10 ? 3 : lv >= 6 ? 2 : lv >= 3 ? 1 : 0);
/** A skill's effect in the phone's language (Vietnamese falls back to English). */
export const effectOf = (k: SkillInfo | undefined, lang: string) => (lang.startsWith("vi") && k?.effect_vi) || k?.effect || "";
/** What the skill does at the tier its level reaches, in the phone's language. */
export const tierText = (k: SkillInfo | undefined, lang: string, lv: number) =>
  ((lang.startsWith("vi") ? k?.tiers_vi : k?.tiers_en) ?? k?.tiers_en)?.[tierOf(lv)] ?? "";

export const EL_COLOR: Record<string, string> = { "Hỏa": "#e4572e", "Thủy": "#2e86ab", "Mộc": "#3e8e41", "Thổ": "#a0785a", "Kim": "#8a8f99", "Phong": "#5fb3b3", "Lôi": "#8e6bd8", "Độc": "#6b8e23", "Băng": "#7fb7d8", "Quang": "#e0b000", "Ám": "#5a4a6a" };
export const elColor = (els?: string[]) => EL_COLOR[els?.[0] ?? ""] ?? "#b8b2a2";
/** One mark per skill type, so the type reads at a glance next to the icon. */
export const TYPE_MARK: Record<string, string> = { attack: "⚔", buff: "▲", debuff: "▼", passive: "◎" };
export const iconUrl = (id: string) => `${(globalThis as { ARENA_ART?: string }).ARENA_ART ?? "/battle-art/"}skill-icons/${id}.png`;

/** The icon square. `size` in px (the art is 36 px, drawn sharp at any size). */
export function SkillIcon({ k, id, size = 44, lv }: { k?: SkillInfo; id: string; size?: number; lv?: number }) {
  const src = k?.icon ?? iconUrl(id);
  const [brokenSrc, setBrokenSrc] = useState("");
  const col = elColor(k?.elements);
  return (
    <span className="relative inline-block shrink-0 rounded-lg border-2 bg-ink" style={{ width: size, height: size, borderColor: col }}>
      {brokenSrc === src ? (
        <span aria-hidden className="flex h-full w-full items-center justify-center text-lg font-black text-white" style={{ background: col }}>
          {(k?.name ?? id).slice(0, 1)}
        </span>
      ) : (
        <img src={src} alt="" width={size - 4} height={size - 4} className="h-full w-full rounded-md" style={{ imageRendering: "pixelated" }} onError={() => setBrokenSrc(src)} />
      )}
      {lv != null && lv > 0 && (
        <span className="absolute -bottom-1.5 -right-1.5 rounded-full border-2 border-ink bg-sand px-1 text-[11px] font-black leading-4 tabular-nums">
          ★{lv}
        </span>
      )}
    </span>
  );
}

/** The short facts line: ⚔ Attack · Mộc · 10 MP · 2 s. */
export function SkillMeta({ k }: { k?: SkillInfo }) {
  const { t } = useTranslation();
  if (!k) return null;
  const el = k.elements[0];
  const rest = [k.mp != null ? t("battle.phone.mp", { n: Math.round(k.mp) }) : null, k.cd != null ? t("battle.phone.cd", { n: k.cd }) : null].filter(Boolean);
  return (
    <span className="block truncate text-xs font-bold text-ink/70">
      {TYPE_MARK[k.type] ?? "•"} {t(`battle.phone.type.${k.type}`, { defaultValue: k.type })}
      {el && <> · <span style={{ color: elColor(k.elements) }}>{el}</span></>}
      {rest.map((p) => ` · ${p}`).join("")}
    </span>
  );
}
