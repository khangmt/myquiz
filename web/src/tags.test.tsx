import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import i18n from "./i18n";
import { cleanTag } from "./components/Tags";
import { ME, mockFetch, renderApp } from "./test-utils";

beforeEach(async () => {
  await i18n.changeLanguage("en");
});

const later = new Date(Date.now() + 20 * 86_400_000).toISOString();
const page = (items: unknown[]) => ({ items, page: 1, pageSize: 20, total: items.length });
const arrays = {
  id: "q1",
  title: "Arrays",
  status: "published",
  visibility: "private",
  questionCount: 3,
  sharedWith: 0,
  updatedAt: later,
  expiresAt: later,
  tags: ["IT001"],
  starred: false,
};
const pointers = { ...arrays, id: "q2", title: "Pointers", tags: [], starred: true };
const myTags = [
  { id: "t1", name: "IT001", count: 1 },
  { id: "t2", name: "Midterm", count: 4 },
];

test("tag names are cleaned like the server does", () => {
  expect(cleanTag("  #Chapter   7 ")).toBe("Chapter 7");
  expect(cleanTag("Mảng & chuỗi")).toBe("Mảng & chuỗi");
  for (const bad of ["", "  ", "#", "a,b", "x".repeat(31)]) expect(cleanTag(bad)).toBeNull();
});

test("my quizzes filter by tag chips, search, sort and star", async () => {
  const calls = mockFetch((url, init) => {
    if (url === "/api/v1/me") return { status: 200, body: ME };
    if (url.startsWith("/api/v1/tags?scope=")) return { status: 200, body: myTags };
    if (url.startsWith("/api/v1/quizzes?")) {
      const tags = new URL(url, "http://x").searchParams.get("tags");
      return { status: 200, body: page(tags ? [arrays] : [pointers, arrays]) };
    }
    if (url === "/api/v1/quizzes/q1/star" && init?.method === "PUT") return { status: 204 };
  });
  renderApp("/quizzes");
  expect(await screen.findByText("Pointers")).toBeTruthy();
  // The starred one shows a filled star; each row shows its tags.
  expect(screen.getByRole("button", { name: 'Unstar "Pointers"' }).getAttribute("aria-pressed")).toBe("true");
  const group = screen.getByRole("group", { name: "Filter by tag" });
  fireEvent.click(await within(group).findByRole("button", { name: /#Midterm/ }));
  await waitFor(() => expect(calls.some((c) => c.url.includes("tags=Midterm"))).toBe(true));
  expect(await screen.findByRole("button", { name: "Clear filters" })).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("Pointers")).toBeNull());

  // A tag on a row filters too; a second one narrows (all of them).
  fireEvent.click(screen.getByRole("button", { name: "#IT001" }));
  await waitFor(() => expect(calls.some((c) => c.url.includes("tags=Midterm%2CIT001"))).toBe(true));

  fireEvent.change(screen.getByLabelText("Search titles, descriptions and tags"), { target: { value: "arr" } });
  await waitFor(() => expect(calls.some((c) => c.url.includes("q=arr"))).toBe(true));
  fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "title" } });
  await waitFor(() => expect(calls.some((c) => c.url.includes("sort=title"))).toBe(true));
  fireEvent.change(screen.getByLabelText("Status"), { target: { value: "draft" } });
  await waitFor(() => expect(calls.some((c) => c.url.includes("status=draft"))).toBe(true));
  fireEvent.click(screen.getByRole("button", { name: /Starred/ }));
  await waitFor(() => expect(calls.some((c) => c.url.includes("starred=true"))).toBe(true));

  fireEvent.click(screen.getByRole("button", { name: 'Star "Arrays"' }));
  await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/quizzes/q1/star" && c.init?.method === "PUT")).toBe(true));
});

test("a tag is added to one quiz, and to several at once", async () => {
  const calls = mockFetch((url, init) => {
    if (url === "/api/v1/me") return { status: 200, body: ME };
    if (url.startsWith("/api/v1/tags?scope=")) return { status: 200, body: myTags };
    if (url.startsWith("/api/v1/quizzes?")) return { status: 200, body: page([pointers, arrays]) };
    if (url === "/api/v1/quizzes/q1/tags" && init?.method === "PUT") return { status: 200, body: JSON.parse(String(init.body)) };
    if (url === "/api/v1/tags/bulk" && init?.method === "POST") return { status: 204 };
  });
  renderApp("/quizzes");
  expect(await screen.findByText("Arrays")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Edit tags" }));
  const input = screen.getByLabelText("Add a tag");
  fireEvent.change(input, { target: { value: "  #Chapter 7 " } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => {
    const put = calls.find((c) => c.url === "/api/v1/quizzes/q1/tags");
    expect(JSON.parse(String(put?.init?.body))).toEqual({ tags: ["IT001", "Chapter 7"] });
  });
  // A bad name is refused before it is sent.
  fireEvent.change(input, { target: { value: "a,b" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByText("A tag is 1 to 30 characters, without commas.")).toBeTruthy();

  // Tick both, add one tag to the two.
  fireEvent.click(screen.getByRole("checkbox", { name: 'Select "Arrays"' }));
  fireEvent.click(screen.getByRole("checkbox", { name: 'Select "Pointers"' }));
  const bar = screen.getByRole("region", { name: "Change tags on the selected quizzes" });
  expect(within(bar).getByText("2 quizzes selected")).toBeTruthy();
  fireEvent.change(within(bar).getByLabelText("Add tag"), { target: { value: "Final" } });
  fireEvent.click(within(bar).getByRole("button", { name: "Add tag" }));
  await waitFor(() => {
    const bulk = calls.find((c) => c.url === "/api/v1/tags/bulk");
    expect(JSON.parse(String(bulk?.init?.body))).toEqual({ quizIds: ["q1", "q2"], add: ["Final"] });
  });
  fireEvent.change(within(bar).getByLabelText("Remove tag"), { target: { value: "Midterm" } });
  fireEvent.click(within(bar).getByRole("button", { name: "Remove tag" }));
  await waitFor(() => {
    const bodies = calls.filter((c) => c.url === "/api/v1/tags/bulk").map((c) => JSON.parse(String(c.init?.body)));
    expect(bodies).toContainEqual({ quizIds: ["q1", "q2"], remove: ["Midterm"] });
  });
});

test("tags are renamed and deleted from Manage tags", async () => {
  const calls = mockFetch((url, init) => {
    if (url === "/api/v1/me") return { status: 200, body: ME };
    if (url.startsWith("/api/v1/tags?scope=")) return { status: 200, body: myTags };
    if (url.startsWith("/api/v1/quizzes?")) return { status: 200, body: page([arrays]) };
    if (url.startsWith("/api/v1/tags/") && (init?.method === "PATCH" || init?.method === "DELETE")) return { status: 204 };
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  renderApp("/quizzes");
  fireEvent.click(await screen.findByRole("button", { name: "Manage tags" }));
  const dialog = await screen.findByRole("dialog");
  const box = await within(dialog).findByLabelText("New name for #Midterm");
  fireEvent.change(box, { target: { value: "Giữa kỳ" } });
  fireEvent.click(within(dialog).getAllByRole("button", { name: "Rename" })[1]);
  await waitFor(() => {
    const patch = calls.find((c) => c.url === "/api/v1/tags/t2" && c.init?.method === "PATCH");
    expect(JSON.parse(String(patch?.init?.body))).toEqual({ name: "Giữa kỳ" });
  });
  fireEvent.click(within(dialog).getAllByRole("button", { name: "Delete" })[0]);
  await waitFor(() => expect(calls.some((c) => c.url === "/api/v1/tags/t1" && c.init?.method === "DELETE")).toBe(true));
});

test("quizzes shared with me can be tagged, filtered and starred too", async () => {
  const calls = mockFetch((url) => {
    if (url === "/api/v1/me") return { status: 200, body: ME };
    if (url === "/api/v1/tags?scope=shared") return { status: 200, body: [{ id: "t9", name: "Hay", count: 1 }] };
    if (url.startsWith("/api/v1/tags?scope=")) return { status: 200, body: [] };
    if (url.startsWith("/api/v1/library?scope=shared"))
      return {
        status: 200,
        body: page([
          {
            id: "s1",
            title: "Strings",
            description: "",
            ownerName: "Minh",
            coverMediaUrl: null,
            questionCount: 5,
            updatedAt: later,
            tags: ["Hay"],
            starred: false,
          },
        ]),
      };
  });
  renderApp("/quizzes?tab=shared");
  expect(await screen.findByText("Strings")).toBeTruthy();
  expect(screen.getByRole("button", { name: 'Star "Strings"' })).toBeTruthy();
  // Owner-only filters are not offered here.
  expect(screen.queryByLabelText("Status")).toBeNull();
  const group = screen.getByRole("group", { name: "Filter by tag" });
  fireEvent.click(await within(group).findByRole("button", { name: /#Hay/ }));
  await waitFor(() => expect(calls.some((c) => c.url.startsWith("/api/v1/library?scope=shared&tags=Hay"))).toBe(true));
});

test("the quiz editor has a Tags field", async () => {
  const doc = {
    id: "q1",
    title: "Arrays",
    description: "",
    coverMediaId: null,
    coverMediaUrl: null,
    visibility: "private",
    status: "draft",
    version: 1,
    updatedAt: later,
    expiresAt: later,
    questions: [],
  };
  const calls = mockFetch((url, init) => {
    if (url === "/api/v1/me") return { status: 200, body: ME };
    if (url === "/api/v1/quizzes/q1") return { status: 200, body: doc };
    if (url.startsWith("/api/v1/tags?scope=")) return { status: 200, body: myTags };
    if (url === "/api/v1/quizzes/q1/tags" && init?.method === "PUT") return { status: 200, body: JSON.parse(String(init.body)) };
    if (url === "/api/v1/quizzes/q1/tags") return { status: 200, body: { tags: ["IT001"] } };
  });
  renderApp("/quizzes/q1/edit");
  expect(await screen.findByText("#IT001")).toBeTruthy();
  const input = screen.getByLabelText("Add a tag");
  fireEvent.change(input, { target: { value: "Chapter 7" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => {
    const put = calls.find((c) => c.url === "/api/v1/quizzes/q1/tags" && c.init?.method === "PUT");
    expect(JSON.parse(String(put?.init?.body))).toEqual({ tags: ["IT001", "Chapter 7"] });
  });
});
