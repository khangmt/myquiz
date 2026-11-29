import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

/** What the host has open on the reveal screen: an option's id, or "q" for the whole question. */
export type ExplainKey = number | "q";

/** Marks the elements that open an explanation; a press on one switches the popup instead of closing it. */
export const EXPLAIN_TRIGGER = "data-explain-trigger";

/**
 * The creator's explanation, shown beside the tile the host clicked. It
 * closes on a press anywhere else or on Esc.
 */
export function ExplanationPopup({
  verdict,
  title,
  text,
  above,
  onClose,
}: {
  verdict: "right" | "wrong" | "why";
  title?: string;
  text: string;
  above?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const press = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || ref.current?.contains(target) || target.closest(`[${EXPLAIN_TRIGGER}]`)) return;
      close.current();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", key);
    };
  }, []);

  const look = {
    right: { border: "border-leaf-deep", head: "bg-leaf-deep text-white", label: t("game.explain.right") },
    wrong: { border: "border-coral", head: "bg-coral text-white", label: t("game.explain.wrong") },
    why: { border: "border-sea", head: "bg-sea text-white", label: t("game.explain.why") },
  }[verdict];

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={look.label}
      className={`absolute left-0 right-0 z-30 animate-pop overflow-hidden rounded-2xl border-[3px] bg-white text-left text-ink shadow-[0_5px_0_var(--color-ink)] ${look.border} ${
        above ? "bottom-full mb-2" : "top-full mt-2"
      }`}
    >
      <div className={`flex items-center gap-2 px-4 py-2 text-base font-extrabold sm:text-lg ${look.head}`}>
        <span aria-hidden>{verdict === "right" ? "✓" : verdict === "wrong" ? "✗" : "💡"}</span>
        <span className="min-w-0 flex-1 truncate">{title ? `${look.label}: ${title}` : look.label}</span>
        <button type="button" onClick={onClose} aria-label={t("game.explain.close")} className="rounded-full px-2 text-lg leading-none hover:bg-white/20">
          ✕
        </button>
      </div>
      <p className="max-h-[40vh] overflow-auto whitespace-pre-wrap break-words px-4 py-3 text-lg font-semibold sm:text-xl">{text}</p>
    </div>
  );
}

/** The 💬 mark on a tile that has an explanation. */
export function ExplainMark() {
  return (
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-white text-base">
      💬
    </span>
  );
}

/** Whether a popup opened from this element should open upwards, so it stays on screen. */
export function opensAbove(el: Element | null): boolean {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.top + r.height / 2 > window.innerHeight / 2;
}

/** The "Why?" button for the question's own explanation, with its popup. */
export function WhyButton({ text, open, above, onToggle, onClose }: { text: string; open: boolean; above: boolean; onToggle: (el: Element) => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="relative mx-auto w-full max-w-2xl">
      <button
        type="button"
        {...{ [EXPLAIN_TRIGGER]: "" }}
        aria-expanded={open}
        onClick={(e) => onToggle(e.currentTarget)}
        className="mx-auto flex items-center gap-2 rounded-full border-[3px] border-ink bg-white px-5 py-2 text-lg font-extrabold shadow-[0_3px_0_var(--color-ink)] transition hover:bg-mint"
      >
        <span aria-hidden>💡</span>
        {t("game.explain.whyButton")}
      </button>
      {open && <ExplanationPopup verdict="why" text={text} above={above} onClose={onClose} />}
    </div>
  );
}
