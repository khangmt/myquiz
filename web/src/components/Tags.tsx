import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiFailure } from "../api/client";
import type { QuizTags } from "../generated/QuizTags";
import type { TagCount } from "../generated/TagCount";

/** Which list a filter bar sits on; tag counts follow it. */
export type ListScope = "mine" | "shared" | "public";
export type Sort = "edited" | "hosted" | "title";

export const TAG_MAX_CHARS = 30;
export const MAX_TAGS_PER_QUIZ = 10;

/** Mirrors the server's rule: trimmed, inner spaces collapsed, no leading
 * `#`, 1 to 30 characters, no comma. Null when it is not a tag. */
export function cleanTag(raw: string): string | null {
  let s = raw.trim();
  if (s.startsWith("#")) s = s.slice(1);
  s = s.split(/\s+/).filter(Boolean).join(" ");
  // eslint-disable-next-line no-control-regex
  if (!s || [...s].length > TAG_MAX_CHARS || /[,\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Everything that changes after tags or stars do. */
export function invalidateLists(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: ["quizzes"] });
  void qc.invalidateQueries({ queryKey: ["library"] });
  void qc.invalidateQueries({ queryKey: ["tags"] });
  void qc.invalidateQueries({ queryKey: ["quizTags"] });
}

export type Filters = {
  q: string;
  tags: string[];
  starred: boolean;
  sort: Sort;
  status: "" | "draft" | "published";
  visibility: "" | "private" | "shared" | "public";
  page: number;
};

/** The list filters, kept in the address bar so a filtered view can be
 * bookmarked or shared with yourself. Other parameters (the tab) stay. */
export function useListFilters() {
  const [params, setParams] = useSearchParams();
  const sortRaw = params.get("sort");
  const statusRaw = params.get("status");
  const visRaw = params.get("visibility");
  const filters: Filters = {
    q: params.get("q") ?? "",
    tags: (params.get("tags") ?? "").split(",").filter(Boolean),
    starred: params.get("starred") === "1",
    sort: sortRaw === "hosted" || sortRaw === "title" ? sortRaw : "edited",
    status: statusRaw === "draft" || statusRaw === "published" ? statusRaw : "",
    visibility: visRaw === "private" || visRaw === "shared" || visRaw === "public" ? visRaw : "",
    page: Math.max(1, Number(params.get("page")) || 1),
  };

  /** Changes some filters; any change but the page goes back to page 1. */
  const update = (patch: Partial<Filters>) => {
    const next = { ...filters, ...(patch.page === undefined ? { page: 1 } : {}), ...patch };
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        const put = (k: string, v: string) => (v ? p.set(k, v) : p.delete(k));
        put("q", next.q);
        put("tags", next.tags.join(","));
        put("starred", next.starred ? "1" : "");
        put("sort", next.sort === "edited" ? "" : next.sort);
        put("status", next.status);
        put("visibility", next.visibility);
        put("page", next.page > 1 ? String(next.page) : "");
        return p;
      },
      { replace: true },
    );
  };

  const toggleTag = (name: string) =>
    update({
      tags: filters.tags.some((t) => same(t, name))
        ? filters.tags.filter((t) => !same(t, name))
        : [...filters.tags, name],
    });

  /** The query string for the API, without the page. */
  const apiQuery = () => {
    const p = new URLSearchParams();
    if (filters.q.trim()) p.set("q", filters.q.trim());
    if (filters.tags.length) p.set("tags", filters.tags.join(","));
    if (filters.starred) p.set("starred", "true");
    if (filters.sort !== "edited") p.set("sort", filters.sort);
    if (filters.status) p.set("status", filters.status);
    if (filters.visibility) p.set("visibility", filters.visibility);
    p.set("page", String(filters.page));
    return p.toString();
  };

  const active =
    filters.q.trim() !== "" || filters.tags.length > 0 || filters.starred || filters.status !== "" || filters.visibility !== "";
  const clear = () => update({ q: "", tags: [], starred: false, status: "", visibility: "" });

  return { filters, update, toggleTag, apiQuery, active, clear };
}

export type ListFilters = ReturnType<typeof useListFilters>;

/** The caller's tags with counts in one scope ("all": every quiz they can use). */
export function useTags(scope: ListScope | "all") {
  return useQuery({
    queryKey: ["tags", scope],
    queryFn: () => api<TagCount[]>(`/tags?scope=${scope}`),
    staleTime: 30_000,
  });
}

function chip(on: boolean) {
  return `rounded-full border px-2.5 py-0.5 text-sm ${
    on ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-indigo-400"
  }`;
}

/** Search, sort, star and tag filters above a quiz list. */
export function FilterBar({ scope, list }: { scope: ListScope; list: ListFilters }) {
  const { t } = useTranslation();
  const { filters, update, toggleTag, active, clear } = list;
  const tags = useTags(scope);
  const [managing, setManaging] = useState(false);
  const [search, setSearch] = useState(filters.q);

  // Search after the user pauses typing; follow the URL when it changes
  // from elsewhere (clear, back button).
  const lastSent = useRef(filters.q);
  useEffect(() => {
    if (filters.q !== lastSent.current) {
      lastSent.current = filters.q;
      setSearch(filters.q);
    }
  }, [filters.q]);
  useEffect(() => {
    if (search === lastSent.current) return;
    const id = setTimeout(() => {
      lastSent.current = search;
      update({ q: search });
    }, 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const select = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm";
  const known = tags.data ?? [];
  // A tag in the URL that this list has no quiz for still shows, so it can
  // be turned off.
  const missing = filters.tags.filter((f) => !known.some((k) => same(k.name, f)));

  return (
    <div className="flex flex-col gap-2">
      {managing && <ManageTags onClose={() => setManaging(false)} />}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("tags.search")}
          aria-label={t("tags.search")}
          className="min-w-48 flex-1 rounded-lg border border-slate-300 px-3 py-2"
        />
        <label className="flex items-center gap-1 text-sm text-slate-600">
          {t("tags.sortBy")}
          <select className={select} value={filters.sort} onChange={(e) => update({ sort: e.target.value as Sort })}>
            <option value="edited">{t(scope === "mine" ? "tags.sort.edited" : "tags.sort.updated")}</option>
            <option value="hosted">{t("tags.sort.hosted")}</option>
            <option value="title">{t("tags.sort.title")}</option>
          </select>
        </label>
        {scope === "mine" && (
          <>
            <select
              className={select}
              aria-label={t("tags.statusFilter")}
              value={filters.status}
              onChange={(e) => update({ status: e.target.value as Filters["status"] })}
            >
              <option value="">{t("tags.anyStatus")}</option>
              <option value="draft">{t("quizzes.status.draft")}</option>
              <option value="published">{t("quizzes.status.published")}</option>
            </select>
            <select
              className={select}
              aria-label={t("tags.visibilityFilter")}
              value={filters.visibility}
              onChange={(e) => update({ visibility: e.target.value as Filters["visibility"] })}
            >
              <option value="">{t("tags.anyVisibility")}</option>
              <option value="private">{t("tags.visibility.private")}</option>
              <option value="shared">{t("tags.visibility.shared")}</option>
              <option value="public">{t("tags.visibility.public")}</option>
            </select>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("tags.filterByTag")}>
        <button type="button" aria-pressed={filters.starred} className={chip(filters.starred)} onClick={() => update({ starred: !filters.starred })}>
          ★ {t("tags.starred")}
        </button>
        {known.map((tag) => {
          const on = filters.tags.some((f) => same(f, tag.name));
          return (
            <button key={tag.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => toggleTag(tag.name)}>
              #{tag.name} <span className={on ? "text-indigo-100" : "text-slate-400"}>{Number(tag.count)}</span>
            </button>
          );
        })}
        {missing.map((name) => (
          <button key={name} type="button" aria-pressed className={chip(true)} onClick={() => toggleTag(name)}>
            #{name}
          </button>
        ))}
        {known.length === 0 && !tags.isPending && <span className="text-sm text-slate-500">{t("tags.noneYet")}</span>}
        <span className="ml-auto flex gap-3 text-sm">
          {active && (
            <button type="button" className="underline" onClick={clear}>
              {t("tags.clear")}
            </button>
          )}
          <button type="button" className="text-slate-600 underline" onClick={() => setManaging(true)}>
            {t("tags.manage")}
          </button>
        </span>
      </div>
    </div>
  );
}

/** ☆ / ★ for one quiz, the caller's own. */
export function StarButton({ quizId, starred, title }: { quizId: string; starred: boolean; title: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => api<void>(`/quizzes/${quizId}/star`, { method: starred ? "DELETE" : "PUT" }),
    onSettled: () => invalidateLists(qc),
  });
  const on = toggle.isPending ? !starred : starred;
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={t(on ? "tags.unstar" : "tags.star", { title })}
      title={t(on ? "tags.unstar" : "tags.star", { title })}
      onClick={() => toggle.mutate()}
      className={`text-xl leading-none ${on ? "text-amber-500" : "text-slate-300 hover:text-amber-400"}`}
    >
      {on ? "★" : "☆"}
    </button>
  );
}

/** The caller's tags on one quiz: pills that filter the list (when
 * `onPick` is given), and an inline editor that saves each change at once.
 * `alwaysOpen` keeps the editor showing, as in the quiz editor. */
export function QuizTagList({
  quizId,
  tags,
  onPick,
  active = [],
  alwaysOpen = false,
}: {
  quizId: string;
  tags: string[];
  onPick?: (name: string) => void;
  active?: string[];
  alwaysOpen?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setEditing] = useState(false);
  const editing = alwaysOpen || open;
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const all = useTags("all");
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const save = useMutation({
    mutationFn: (next: string[]) => api<QuizTags>(`/quizzes/${quizId}/tags`, { method: "PUT", json: { tags: next } }),
    onSuccess: () => {
      setError(null);
      invalidateLists(qc);
    },
    onError: (e) => setError(e instanceof ApiFailure ? e.code : "INTERNAL"),
  });

  const add = () => {
    const name = cleanTag(input);
    if (!input.trim()) return;
    if (!name) return setError("BAD_TAG");
    setInput("");
    if (tags.some((x) => same(x, name))) return;
    if (tags.length >= MAX_TAGS_PER_QUIZ) return setError("TOO_MANY_TAGS");
    save.mutate([...tags, name]);
  };

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const suggestions = (all.data ?? []).filter((s) => !tags.some((x) => same(x, s.name)));

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {tags.map((name) => {
        const on = active.some((a) => same(a, name));
        return (
          <span
            key={name}
            className={`inline-flex items-center rounded-full text-xs font-medium ${
              on ? "bg-indigo-600 text-white" : "bg-indigo-50 text-indigo-800"
            }`}
          >
            {onPick ? (
              <button type="button" className="px-2 py-0.5" title={t("tags.filterBy", { name })} onClick={() => onPick(name)}>
                #{name}
              </button>
            ) : (
              <span className="py-0.5 pl-2 pr-1">#{name}</span>
            )}
            {editing && (
              <button
                type="button"
                aria-label={t("tags.remove", { name })}
                className="pr-1.5 font-bold opacity-70 hover:opacity-100"
                onClick={() => save.mutate(tags.filter((x) => x !== name))}
              >
                ×
              </button>
            )}
          </span>
        );
      })}
      {editing ? (
        <span className="inline-flex items-center gap-1">
          <input
            ref={inputRef}
            value={input}
            list={listId}
            maxLength={TAG_MAX_CHARS + 1}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                add();
              } else if (e.key === "Escape" && !alwaysOpen) {
                setEditing(false);
              }
            }}
            placeholder={t("tags.addPlaceholder")}
            aria-label={t("tags.add")}
            className={alwaysOpen ? "w-48 rounded-lg border-2 border-slate-300 px-2 py-1 text-sm" : "w-36 rounded border border-slate-300 px-1.5 py-0.5 text-xs"}
          />
          <datalist id={listId}>
            {suggestions.map((s) => (
              <option key={s.id} value={s.name} />
            ))}
          </datalist>
          {alwaysOpen ? (
            <button type="button" className="text-xs underline" onClick={add}>
              {t("tags.add")}
            </button>
          ) : (
            <button
              type="button"
              className="text-xs underline"
              onClick={() => {
                add();
                setEditing(false);
              }}
            >
              {t("tags.done")}
            </button>
          )}
        </span>
      ) : (
        <button
          type="button"
          className="rounded-full border border-indigo-300 bg-white px-2.5 py-0.5 text-xs font-semibold text-indigo-700 hover:border-indigo-500 hover:bg-indigo-50"
          onClick={() => setEditing(true)}
        >
          <span aria-hidden>🏷 </span>
          {tags.length ? t("tags.edit") : t("tags.addFirst")}
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-red-700">
          {t(`errors.${error}`, { defaultValue: t("errors.INTERNAL") })}
        </span>
      )}
    </div>
  );
}

/** Shown while some quizzes are ticked: add or remove a tag on all of them. */
export function BulkTagBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const all = useTags("all");
  const listId = useId();
  const [addName, setAddName] = useState("");
  const [removeName, setRemoveName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (body: { add?: string[]; remove?: string[] }) =>
      api<void>("/tags/bulk", { method: "POST", json: { quizIds: ids, ...body } }),
    onSuccess: () => {
      setError(null);
      setAddName("");
      setRemoveName("");
      invalidateLists(qc);
    },
    onError: (e) => setError(e instanceof ApiFailure ? e.code : "INTERNAL"),
  });
  const add = () => {
    const name = cleanTag(addName);
    if (!name) return setError("BAD_TAG");
    run.mutate({ add: [name] });
  };
  return (
    <div
      role="region"
      aria-label={t("tags.bulkRegion")}
      className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm"
    >
      <span className="font-semibold">{t("tags.selected", { count: ids.length })}</span>
      <input
        value={addName}
        list={listId}
        onChange={(e) => setAddName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        placeholder={t("tags.addPlaceholder")}
        aria-label={t("tags.bulkAdd")}
        className="w-40 rounded border border-slate-300 px-2 py-1"
      />
      <datalist id={listId}>
        {(all.data ?? []).map((s) => (
          <option key={s.id} value={s.name} />
        ))}
      </datalist>
      <button type="button" disabled={run.isPending || !addName.trim()} className="rounded bg-indigo-600 px-2 py-1 font-semibold text-white disabled:opacity-50" onClick={add}>
        {t("tags.bulkAdd")}
      </button>
      {(all.data ?? []).length > 0 && (
        <>
          <select
            aria-label={t("tags.bulkRemove")}
            value={removeName}
            onChange={(e) => setRemoveName(e.target.value)}
            className="rounded border border-slate-300 bg-white px-2 py-1"
          >
            <option value="">{t("tags.pickTag")}</option>
            {(all.data ?? []).map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={run.isPending || !removeName}
            className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-50"
            onClick={() => run.mutate({ remove: [removeName] })}
          >
            {t("tags.bulkRemove")}
          </button>
        </>
      )}
      <button type="button" className="ml-auto underline" onClick={onDone}>
        {t("tags.clearSelection")}
      </button>
      {error && (
        <span role="alert" className="w-full text-red-700">
          {t(`errors.${error}`, { defaultValue: t("errors.INTERNAL") })}
        </span>
      )}
    </div>
  );
}

/** Rename or delete tags everywhere. */
function ManageTags({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const all = useTags("all");
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const done = {
    onSuccess: () => {
      setError(null);
      setNames({});
      invalidateLists(qc);
    },
    onError: (e: unknown) => setError(e instanceof ApiFailure ? e.code : "INTERNAL"),
  };
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api<void>(`/tags/${id}`, { method: "PATCH", json: { name } }),
    ...done,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api<void>(`/tags/${id}`, { method: "DELETE" }),
    ...done,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-tags-title"
        className="flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="manage-tags-title" className="text-lg font-bold">
          {t("tags.manageTitle")}
        </h2>
        <p className="text-sm text-slate-600">{t("tags.manageIntro")}</p>
        {all.isPending && <p className="text-slate-500">{t("common.loading")}</p>}
        {all.data?.length === 0 && <p className="text-slate-500">{t("tags.noneYet")}</p>}
        <ul className="flex flex-col gap-2">
          {all.data?.map((tag) => {
            const value = names[tag.id] ?? tag.name;
            const name = cleanTag(value);
            const changed = name !== null && name !== tag.name;
            return (
              <li key={tag.id} className="flex items-center gap-2">
                <input
                  value={value}
                  aria-label={t("tags.renameLabel", { name: tag.name })}
                  onChange={(e) => setNames({ ...names, [tag.id]: e.target.value })}
                  onKeyDown={(e) => e.key === "Enter" && changed && rename.mutate({ id: tag.id, name })}
                  className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1"
                />
                <span className="w-16 text-right text-xs text-slate-500">{t("tags.quizCount", { count: Number(tag.count) })}</span>
                <button
                  type="button"
                  disabled={!changed || rename.isPending}
                  className="text-sm underline disabled:opacity-40"
                  onClick={() => name && rename.mutate({ id: tag.id, name })}
                >
                  {t("tags.rename")}
                </button>
                <button
                  type="button"
                  className="text-sm text-red-700 underline"
                  onClick={() => {
                    if (window.confirm(t("tags.confirmDelete", { name: tag.name }))) remove.mutate(tag.id);
                  }}
                >
                  {t("tags.delete")}
                </button>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {t(`errors.${error}`, { defaultValue: t("errors.INTERNAL") })}
          </p>
        )}
        <div className="flex justify-end">
          <button type="button" className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white" onClick={onClose}>
            {t("tags.close")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The Tags field of the quiz editor: the caller's own tags on this quiz. */
export function EditorTags({ quizId }: { quizId: string }) {
  const { t } = useTranslation();
  const tags = useQuery({
    queryKey: ["quizTags", quizId],
    queryFn: () => api<QuizTags>(`/quizzes/${quizId}/tags`),
  });
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t("tags.editorLabel")}</span>
      {tags.data ? <QuizTagList quizId={quizId} tags={tags.data.tags} alwaysOpen /> : <span className="text-sm text-slate-500">{t("common.loading")}</span>}
      <span className="text-xs text-slate-500">{t("tags.editorHint")}</span>
    </div>
  );
}
