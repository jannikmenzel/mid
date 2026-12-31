import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dataChanged, IS_MAC, MomentProvider, ToastProvider, useToast } from "@mid/ui";
import App from "./App";
import { parseNumber } from "./lib/labels";
import { saveAll } from "./lib/leave";
import { createBackend, type Backend } from "./test-backend";

const held = vi.hoisted(() => ({ backend: null as unknown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (command: string, args: never, options: never) => (held.backend as Backend).invoke(command, args, options) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

let backend: Backend;

beforeEach(() => {
  backend = createBackend();
  held.backend = backend;
  window.history.replaceState(null, "");
  localStorage.clear();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

let toast: ReturnType<typeof useToast>;
const Grab = () => ((toast = useToast()), null);

function show() {
  return render(
    <ToastProvider>
      <MomentProvider>
        <App />
        <Grab />
      </MomentProvider>
    </ToastProvider>,
  );
}

const nav = async (name: string) => {
  const button = await waitFor(() => within(screen.getAllByRole("navigation")[0]).getByRole("button", { name }));
  await act(async () => fireEvent.click(button));
};
const openTypes = async () => {
  await nav("Space: Mine");
  await press("Types and properties");
};
const press = async (name: string | RegExp) => {
  const [button] = await screen.findAllByRole("button", { name });
  await act(async () => fireEvent.click(button));
};
const editor = () => screen.findByRole("textbox", { name: "Page content" });
const type = async (text: string) => {
  const element = (await editor()) as HTMLElement & { editor: { commands: { insertContent: (text: string) => void } } };
  await act(async () => void element.editor.commands.insertContent(text));
};
const bodyOf = (id: string) => backend.pages.get(id)?.markdown;

describe("Midashi", () => {
  it("creates a page, keeps title and text when leaving at once", async () => {
    show();
    await nav("All pages");
    await press("New page");
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Garden" } });
    await type("Seeds");
    await nav("All pages");
    expect(await screen.findByRole("button", { name: "Garden" })).toBeTruthy();
    const page = [...backend.pages.values()].find((p) => p.title === "Garden");
    await waitFor(() => expect(page?.markdown.trim()).toBe("Seeds"));
  });

  it("asks before one of two texts wins", async () => {
    const id = backend.add("Garden", "one");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    Object.assign(backend.get(id), { markdown: "theirs", version: 9 });
    await type("mine ");
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toBeTruthy();
    expect(bodyOf(id)).toBe("theirs");
    await press("Load the change");
    await waitFor(async () => expect((await editor()).textContent).toBe("theirs"));
    expect(backend.calls.some((c) => c.command === "keep_version" && String(c.args.markdown).includes("mine"))).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a change from outside while nothing is being written", async () => {
    const id = backend.add("Garden", "one");
    show();
    await nav("All pages");
    await press("Garden");
    await waitFor(async () => expect((await editor()).textContent).toBe("one"));
    Object.assign(backend.get(id), { markdown: "two", version: 9 });
    await act(async () => dataChanged());
    await waitFor(async () => expect((await editor()).textContent).toBe("two"));
  });

  it("follows links between pages and goes back step by step", async () => {
    const garden = backend.add("Garden", "Beds");
    backend.add("Plan", `See [Garden](midashi://page/${garden})`);
    show();
    await nav("All pages");
    await press("Plan");
    fireEvent.click(await screen.findByRole("link", { name: "Garden" }));
    expect(((await screen.findByDisplayValue("Garden")) as HTMLElement).tagName).toBe("TEXTAREA");
    await press("Properties");
    await press(/^Linked from/);
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Plan/ })));
    expect(await screen.findByDisplayValue("Plan")).toBeTruthy();
    await act(async () => window.history.back());
    expect(await screen.findByDisplayValue("Garden")).toBeTruthy();
    await press("Properties");
    await act(async () => window.history.back());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByDisplayValue("Garden")).toBeTruthy();
    await act(async () => window.history.back());
    expect(await screen.findByDisplayValue("Plan")).toBeTruthy();
    await act(async () => window.history.back());
    expect(await screen.findByRole("heading", { name: "All pages" })).toBeTruthy();
  });

  it("goes back to the view a page was opened from", async () => {
    backend.add("Dig", "", { type_id: "task" });
    show();
    await openTypes();
    await press("Task");
    await press("Dig");
    await screen.findByDisplayValue("Dig");
    await act(async () => window.history.back());
    await screen.findByRole("heading", { name: "Task" });
    expect(screen.queryByRole("table")).toBeNull();
    await press("Table");
    await screen.findByRole("table");
    await press("Dig");
    await screen.findByDisplayValue("Dig");
    await act(async () => window.history.back());
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  it("does not count the open page twice", async () => {
    const garden = backend.add("Garden", "");
    backend.invoke("save_nav", { input: { id: null, space_id: backend.get(garden).space_id, parent: null, kind: "page", target: garden, name: null } });
    show();
    await nav("All pages");
    await press("Garden");
    await screen.findByDisplayValue("Garden");
    await nav("Garden");
    await nav("Garden");
    await act(async () => window.history.back());
    expect(await screen.findByRole("heading", { name: "All pages" })).toBeTruthy();
  });

  it("opens the home page of the space only once", async () => {
    const garden = backend.add("Garden", "");
    backend.spaces[0].home = garden;
    show();
    await screen.findByDisplayValue("Garden");
    await nav("All pages");
    await press("Garden");
    await screen.findByDisplayValue("Garden");
    await waitFor(() => expect(window.history.state.route).toBe("start"));
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("creates a type with a property and uses it", async () => {
    show();
    await openTypes();
    await press("New type");
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Book" } });
    await press("New property");
    fireEvent.change(screen.getByRole("textbox", { name: "Name of the property" }), { target: { value: "Author" } });
    await press("Save");
    expect(await screen.findByRole("heading", { name: "Book" })).toBeTruthy();
    await press("New page");
    await press("Properties");
    const author = await screen.findByRole("textbox", { name: "Author" });
    fireEvent.change(author, { target: { value: "Ada" } });
    await act(async () => fireEvent.blur(author));
    await waitFor(() => expect(Object.values([...backend.pages.values()][0].values)).toEqual(["Ada"]));
  });

  it("folds empty properties of a page and keeps a row in place while it is filled", async () => {
    const id = backend.add("Dig", "", { type_id: "task", values: { status: "todo" } });
    show();
    await nav("All pages");
    await press("Dig");
    await editor();
    await press("Properties");
    const fold = await screen.findByRole("button", { name: /empty propert/ });
    expect(screen.getByRole("button", { name: "Status" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Effort" })).toBeNull();
    await act(async () => fireEvent.click(fold));
    const effort = screen.getByRole("textbox", { name: "Effort" });
    fireEvent.change(effort, { target: { value: "3" } });
    await act(async () => fireEvent.blur(effort));
    await waitFor(() => expect(backend.get(id).values.effort).toBe(3));
    expect(screen.getByRole("textbox", { name: "Effort" })).toBe(effort);
    await act(async () => fireEvent.click(fold));
    expect(screen.getByRole("textbox", { name: "Effort" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Project" })).toBeNull();
  });

  it("keeps a hidden page out of the list and lists it on its own tab", async () => {
    const id = backend.add("Free hour");
    backend.add("Garden");
    show();
    await nav("All pages");
    await press("Free hour");
    await editor();
    await press("Properties");
    await act(async () => fireEvent.click(await screen.findByRole("checkbox", { name: "Hidden" })));
    await waitFor(() => expect(backend.get(id).unlisted).toBe(true));
    await press("Close");
    await nav("All pages");
    await screen.findByRole("button", { name: /Garden/ });
    expect(screen.queryByRole("button", { name: /Free hour/ })).toBeNull();
    await press(/^Hidden/);
    expect(await screen.findByRole("button", { name: /Free hour/ })).toBeTruthy();
  });

  it("narrows a page when full width is switched off", async () => {
    const id = backend.add("Garden");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    expect(document.querySelector("[data-narrow]")).toBeNull();
    await press("Properties");
    const toggle = await screen.findByRole("checkbox", { name: "Full width" });
    await act(async () => fireEvent.click(toggle));
    await waitFor(() => expect(document.querySelector("[data-narrow]")).toBeTruthy());
    expect(backend.get(id).narrow).toBe(true);
    await act(async () => fireEvent.click(toggle));
    await waitFor(() => expect(document.querySelector("[data-narrow]")).toBeNull());
  });

  it("shows databases in a template as plain lines without entries", async () => {
    backend.add("Dig", "", { type_id: "task" });
    backend.types.find((type) => type.id === "project")!.template = "[Task](midashi://database/plan)\n\n[](midashi://database/fresh)\n";
    backend.views.push({ ...backend.views[1], id: "plan-1", block_id: "plan" });
    show();
    await openTypes();
    await press("Project");
    await press("Edit type");
    await press(/^TemplateTask$/);
    const sheet = within(screen.getByRole("dialog"));
    expect(await sheet.findByText("Task")).toBeTruthy();
    expect(await sheet.findByRole("textbox", { name: "Name of the database" })).toBeTruthy();
    expect(sheet.queryByText("Dig")).toBeNull();
    expect(sheet.queryByRole("table")).toBeNull();
  });

  it("shows eight cards per board column and more on request", async () => {
    for (let n = 1; n <= 23; n++) backend.add(`Dig ${n}`, "", { type_id: "task", values: { status: "todo" } });
    show();
    await openTypes();
    await press("Task");
    const column = within(await screen.findByRole("region", { name: "To do" }));
    expect(column.getAllByRole("article")).toHaveLength(8);
    expect(column.getByText("23")).toBeTruthy();
    await press("Load more");
    expect(column.getAllByRole("article")).toHaveLength(16);
    await press("Load more");
    expect(column.getAllByRole("article")).toHaveLength(23);
    expect(column.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("empties the trash from the header after asking", async () => {
    const id = backend.add("Garden", "", { trashed_at: "2026-12-01T00:00:00.000Z" });
    show();
    await nav("All pages");
    await press(/^Trash/);
    await screen.findByRole("button", { name: /Garden/ });
    expect(screen.queryByRole("button", { name: "New page" })).toBeNull();
    await press("Empty trash");
    expect(backend.pages.has(id)).toBe(true);
    await press(/Sure\?$/);
    await waitFor(() => expect(backend.pages.has(id)).toBe(false));
    await press(/^All$/);
    expect((await screen.findAllByRole("button", { name: "New page" })).length).toBeGreaterThan(0);
  });

  it("unfolds one property of a type at a time", async () => {
    show();
    await openTypes();
    await press("Task");
    await press("Edit type");
    const names = () => screen.queryAllByRole("textbox", { name: "Name of the property" }).map((input) => (input as HTMLInputElement).value);
    expect(names()).toEqual([]);
    await press(/^Status/);
    expect(names()).toEqual(["Status"]);
    await press(/^Effort/);
    expect(names()).toEqual(["Effort"]);
    await press("New property");
    expect(names()).toEqual([""]);
  });

  it("moves a page on the board and keeps a changed view", async () => {
    const id = backend.add("Dig", "", { type_id: "task", values: { status: "todo" } });
    show();
    await openTypes();
    await press("Task");
    const column = await screen.findByRole("region", { name: "Done" });
    const data = new Map([["application/x-midashi-page", `${id} todo`]]);
    const dataTransfer = { types: [...data.keys()], getData: (kind: string) => data.get(kind) ?? "", setData: () => {} };
    await act(async () => fireEvent.drop(column, { dataTransfer }));
    await waitFor(() => expect(within(screen.getByRole("region", { name: "Done" })).getByText("Dig")).toBeTruthy());
    expect(backend.get(id).values.status).toBe("done");
    await press("Table");
    await press("Edit view");
    await press(/^Visible properties/);
    fireEvent.click(await screen.findByRole("switch", { name: /Due/ }));
    await press("Save");
    await waitFor(() => expect(screen.queryByRole("columnheader", { name: /^Due/ })).toBeNull());
    expect(backend.views.find((v) => v.id === "table")?.config.hidden).toEqual(["due"]);
    await press("Board");
    await press("Edit view");
    await press("Large");
    await press("Save");
    await waitFor(() => expect(screen.getByRole("region", { name: "Done" }).className).toContain("w-88"));
    expect(backend.views.find((v) => v.id === "board")?.config.size).toBe("large");
  });

  it("duplicates a page and opens the copy", async () => {
    backend.add("Garden", "Seeds");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    await press("Properties");
    await press("Duplicate");
    await waitFor(() => expect([...backend.pages.values()].map((page) => page.title)).toContain("Garden (copy)"));
    await waitFor(async () => expect(((await screen.findByRole("textbox", { name: "Title" })) as HTMLTextAreaElement).value).toBe("Garden (copy)"));
  });

  it("finds words of the open page in the main search", async () => {
    backend.add("Garden", "# Spring\n\nSow the seeds\n\n## Beds\n\nMore");
    backend.add("Shed", "Old seeds");
    show();
    await nav("All pages");
    await press("Garden");
    const page = await editor();
    await act(async () => fireEvent.keyDown(window, { key: "f", [IS_MAC ? "metaKey" : "ctrlKey"]: true }));
    fireEvent.change(await screen.findByPlaceholderText("Search pages or run an action…"), { target: { value: "seeds" } });
    await screen.findByText("Old seeds");
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options).toEqual([expect.stringContaining("Sow the seedsSpring"), expect.stringContaining("Shed")]);
    await act(async () => fireEvent.click(screen.getAllByRole("option")[0]));
    expect(page.querySelector(".hit")?.textContent).toBe("seeds");
    expect(screen.queryByRole("button", { name: "Find in this page" })).toBeNull();
  });

  it("shows the headings below the title and remembers it", async () => {
    backend.add("Garden", "# Spring\n\nSow\n\n## Beds\n\nMore\n");
    const view = show();
    await nav("All pages");
    await press("Garden");
    await editor();
    expect(screen.queryByRole("navigation", { name: "Contents" })).toBeNull();
    await press("Contents");
    const list = within(screen.getByRole("navigation", { name: "Contents" }));
    expect(list.getAllByRole("button").map((button) => button.textContent)).toEqual(["Spring", "Beds"]);
    await act(async () => fireEvent.click(list.getByRole("button", { name: "Beds" })));
    view.unmount();
    show();
    await nav("All pages");
    await press("Garden");
    await screen.findByRole("navigation", { name: "Contents" });
    await press("Contents");
    expect(screen.queryByRole("navigation", { name: "Contents" })).toBeNull();
  });

  it("calculates below a simple table", async () => {
    const id = backend.add("Grades", '<!-- totals: ["","SUM([])"] -->\n\n| Course | Credits |\n| - | - |\n| Logic | 6 |\n| Optics | 9 |\n');
    show();
    await nav("All pages");
    await press("Grades");
    await editor();
    await press("Calculate: Credits");
    const average = await screen.findByRole("option", { name: "Average" });
    await act(async () => fireEvent.click(average));
    await waitFor(() => expect(bodyOf(id)).toContain('"AVG([])"'));
    expect((await screen.findByRole("button", { name: "Calculate: Credits" })).textContent).toContain("7.5");
  });

  it("moves a page to the trash and back", async () => {
    const id = backend.add("Garden", "Beds");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    await press("Properties");
    await press("Move to trash");
    await screen.findByText("This page is in the trash.");
    expect(backend.get(id).trashed_at).toBeTruthy();
    await press("Restore");
    await waitFor(() => expect(backend.get(id).trashed_at).toBeNull());
  });

  it("finds page texts in the palette", async () => {
    backend.add("Garden", "Water the tomatoes");
    show();
    await screen.findByRole("heading", { name: "All pages" });
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.change(await screen.findByPlaceholderText("Search pages or run an action…"), { target: { value: "tomatoes" } });
    fireEvent.click(await screen.findByText("Water the tomatoes"));
    expect(await screen.findByDisplayValue("Garden")).toBeTruthy();
  });

  it("only opens web and mail links outside", async () => {
    backend.add("Links", "[web](https://example.org) [file](file:///etc/passwd) [odd](midashi://page/../x)");
    show();
    await nav("All pages");
    await press("Links");
    await editor();
    for (const link of screen.getAllByRole("link")) await act(async () => fireEvent.click(link));
    expect(backend.calls.filter((c) => c.command === "open_link").map((c) => c.args.url)).toEqual(["https://example.org"]);
    expect(screen.getByDisplayValue("Links")).toBeTruthy();
  });

  it("keeps the text when a message appears while typing", async () => {
    const id = backend.add("Garden", "one");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    await type("fresh ");
    await act(async () => toast.error("Something else"));
    expect((await editor()).textContent).toContain("fresh");
    await waitFor(() => expect(bodyOf(id)).toContain("fresh"), { timeout: 3000 });
  });

  it("keeps the own text in the history when leaving an open conflict", async () => {
    const id = backend.add("Garden", "one");
    show();
    await nav("All pages");
    await press("Garden");
    await editor();
    Object.assign(backend.get(id), { markdown: "theirs", version: 9 });
    await type("mine ");
    await openTypes();
    await waitFor(() => expect(backend.calls.some((c) => c.command === "keep_version" && String(c.args.markdown).includes("mine"))).toBe(true));
    expect(bodyOf(id)).toBe("theirs");
  });

  it("saves title, text and properties before the app closes", async () => {
    const id = backend.add("Dig", "", { type_id: "task" });
    show();
    await nav("All pages");
    await press("Dig");
    await type("Deep");
    await press("Properties");
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Dig  deep " } });
    fireEvent.change(screen.getByRole("textbox", { name: "Effort" }), { target: { value: "1,500" } });
    await act(async () => void (await saveAll()));
    expect(bodyOf(id)?.trim()).toBe("Deep");
    expect(backend.get(id).title.trim()).toBe("Dig  deep");
    expect(backend.get(id).values.effort).toBe(1500);
  });

  it("shows a restored version at once", async () => {
    const id = backend.add("Garden", "one");
    show();
    await nav("All pages");
    await press("Garden");
    await type("two ");
    await waitFor(() => expect(bodyOf(id)).toContain("two"), { timeout: 3000 });
    await press("Properties");
    const history = await screen.findByRole("region", { name: "History" });
    const [entry] = await within(history).findAllByRole("listitem");
    fireEvent.click(within(entry).getByRole("button"));
    expect(within(entry).getByText("one")).toBeTruthy();
    await press("Restore");
    await waitFor(async () => expect((await editor()).textContent).toBe("one"));
  });

  it("shows the latest versions first and the rest on request", async () => {
    const id = backend.add("Garden", "one");
    for (let i = 0; i < 11; i++) await backend.invoke("keep_version", { pageId: id, markdown: `text ${i}` } as never);
    show();
    await nav("All pages");
    await press("Garden");
    await press("Properties");
    const history = await screen.findByRole("region", { name: "History" });
    await waitFor(() => expect(within(history).getAllByRole("listitem")).toHaveLength(8));
    fireEvent.click(within(history).getByRole("button", { name: "3 more" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(11);
  });

  it("fills a new space on its own and keeps the navigation apart", async () => {
    backend.add("Garden");
    show();
    await nav("Space: Mine");
    await press("New space");
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Uni" } });
    await press("Save");
    await screen.findByRole("button", { name: "Space: Uni" });
    expect(await screen.findByText("No pages yet")).toBeTruthy();
    await press("New page");
    fireEvent.change(await screen.findByRole("textbox", { name: "Title" }), { target: { value: "Week" } });
    await press("Properties");
    await press("Add to navigation");
    await nav("Week");
    const uni = backend.spaces[1].id;
    expect([...backend.pages.values()].map((page) => page.space_id)).toEqual(["main", uni]);
    expect(backend.nav.map((entry) => entry.space_id)).toEqual([uni]);
    await nav("Space: Uni");
    await press(/^Mine/);
    await screen.findByRole("button", { name: "Garden" });
    expect(screen.queryByRole("button", { name: "Week" })).toBeNull();
  });

  it("sorts the navigation into groups by dragging", async () => {
    const entry = (id: string, kind: "page" | "group", target: string | null) => ({ id, space_id: "main", parent: null, kind, target, name: kind === "group" ? "Term" : null });
    backend.nav.push(entry("n1", "page", backend.add("Garden")), entry("n2", "group", null));
    show();
    const rail = await screen.findByRole("list", { name: "Navigation of the space" });
    const group = await within(rail).findByRole("button", { name: "Term" });
    const dataTransfer = { types: ["application/x-midashi-nav"], getData: () => "n1", setData: () => {} };
    vi.spyOn(group.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 30));
    await act(async () => fireEvent(group.parentElement!, Object.assign(new MouseEvent("drop", { bubbles: true, cancelable: true, clientY: 15 }), { dataTransfer })));
    expect(backend.nav.map(({ id, parent }) => [id, parent])).toEqual([
      ["n2", null],
      ["n1", "n2"],
    ]);
    await press("Term");
    expect(within(rail).queryByRole("button", { name: "Garden" })).toBeNull();
  });

  it("creates a database inside a page and writes into its cells", async () => {
    const id = backend.add("Garden", "[](midashi://database/block)\n");
    show();
    await nav("All pages");
    await press("Garden");
    fireEvent.change(await screen.findByRole("textbox", { name: "Name of the database" }), { target: { value: "Beds" } });
    await press("New database");
    await waitFor(() => expect(bodyOf(id)).toBe("[Beds](midashi://database/block)\n"), { timeout: 3000 });
    const beds = backend.types.find((type) => type.name === "Beds")!;
    expect(backend.views.find((view) => view.block_id === "block")?.type_id).toBe(beds.id);
    await press("New property");
    fireEvent.change(await screen.findByRole("textbox", { name: "Name" }), { target: { value: "Plant" } });
    await press("Save");
    await screen.findByRole("columnheader", { name: /^Plant/ });
    await press("New");
    const title = await within(screen.getByRole("table")).findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "North" } });
    await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
    await act(async () => fireEvent.click(await screen.findByRole("cell", { name: "Plant: North" })));
    const plant = await screen.findByRole("textbox", { name: "Plant" });
    fireEvent.change(plant, { target: { value: "Beans" } });
    await act(async () => fireEvent.blur(plant));
    expect(await screen.findByText("Beans")).toBeTruthy();
    const row = [...backend.pages.values()].find((page) => page.title === "North")!;
    expect([row.type_id, Object.values(row.values)]).toEqual([beds.id, ["Beans"]]);
  });

  it("keeps clicks in a database away from the focus of the editor", async () => {
    backend.add("Garden", "[Task](midashi://database/plan)\n");
    backend.views.push({ ...backend.views[1], id: "plan-1", block_id: "plan" });
    show();
    await nav("All pages");
    await press("Garden");
    const button = await screen.findByRole("button", { name: "New view" });
    expect(button.closest("[tabindex]")!.contains(await editor())).toBe(false);
    expect((await editor()).contains(button.closest("[tabindex='-1']"))).toBe(true);
  });

  it("shows a page once its databases are loaded and ends it with a paragraph", async () => {
    backend.add("Garden", "Before\n\n[Task](midashi://database/late)", {});
    backend.add("Dig", "", { type_id: "task" });
    backend.views.push({ ...backend.views[1], id: "late", block_id: "late" });
    show();
    await nav("All pages");
    await press("Garden");
    const page = await editor();
    expect(backend.calls.filter(({ command }) => command === "query_pages")).not.toHaveLength(0);
    expect(within(page).getByRole("button", { name: "Dig" })).toBeTruthy();
    expect(page.lastElementChild?.tagName).toBe("P");
  });

  it("opens a menu with a right click on pages, rows and navigation entries", async () => {
    const id = backend.add("Garden", "", { type_id: "task" });
    show();
    await nav("All pages");
    const item = async () => screen.findByRole("button", { name: "Garden" });
    fireEvent.contextMenu(await item());
    await press("Add to navigation");
    await waitFor(() => expect(backend.nav.map((entry) => entry.target)).toEqual([id]));
    const entry = await waitFor(() => within(screen.getAllByRole("navigation")[0]).getByRole("button", { name: "Garden" }));
    fireEvent.contextMenu(entry);
    await press("Move to trash");
    expect(backend.get(id).trashed_at).not.toBeNull();
    await press(/^Trash/);
    fireEvent.contextMenu(within(screen.getByRole("main")).getByRole("button", { name: "Garden" }));
    await press("Delete for good");
    expect(backend.pages.has(id)).toBe(true);
    await press(/Sure\?$/);
    await waitFor(() => expect(backend.pages.has(id)).toBe(false));
  });

  it("leaves pages without a title blank on a board", async () => {
    const id = backend.add("", "", { type_id: "task", values: { status: "todo" } });
    backend.add("Garden", "[Task](midashi://database/hours)");
    backend.views.push({ ...backend.views[0], id: "hours", block_id: "hours" });
    show();
    await nav("All pages");
    await press("Garden");
    const column = await screen.findByRole("region", { name: "To do" });
    expect(within(column).queryByText("Untitled")).toBeNull();
    fireEvent.click(within(column).getByRole("button", { name: "Untitled" }));
    await waitFor(() => expect(window.history.state.params.id).toBe(id));
  });

  it("shows only what belongs to this page and links new rows to it", async () => {
    const garden = backend.add("Garden", "[Task](midashi://database/block)", { type_id: "project" });
    backend.add("Dig", "", { type_id: "task", values: { project: [garden] } });
    backend.add("Read", "", { type_id: "task" });
    backend.views.push({ id: "own", type_id: "task", block_id: "block", name: "Open", layout: "table", config: { ...backend.views[1].config, filters: [{ property: "project", op: "is", value: ["this"] }] } });
    show();
    await nav("All pages");
    await press("Garden");
    const table = await screen.findByRole("table");
    await within(table).findByRole("button", { name: "Dig" });
    expect(within(table).queryByText("Read")).toBeNull();
    await press("New");
    await waitFor(() => expect([...backend.pages.values()].filter((page) => String(page.values.project) === garden)).toHaveLength(2));
  });

  it("shows a key figure in a page that follows the data and opens the database", async () => {
    const id = backend.add("Dig", "", { type_id: "task", values: { status: "done", effort: 3 } });
    backend.add("Water", "", { type_id: "task", values: { status: "todo", effort: 1 } });
    backend.add("Garden", "[Task](midashi://database/kpi)");
    backend.views.push({ ...backend.views[1], id: "kpi-1", block_id: "kpi", name: "Progress", layout: "metric", config: { ...backend.views[1].config, measure: 'SUMIF([status]; "Done"; [effort]) / SUM([effort])', note: "of {SUM([effort])} hours", format: "percent" } });
    show();
    await nav("All pages");
    await press("Garden");
    await screen.findByRole("button", { name: /^Progress ?75% ?of 4 hours$/ });
    expect(screen.queryByRole("button", { name: "Progress" })).toBeNull();
    backend.get(id).values.effort = 1;
    await act(async () => dataChanged());
    await press(/^Progress ?50% ?of 2 hours$/);
    await waitFor(() => expect(window.history.state.params.id).toBe("task"));
  });

  it("shows subrows below their row, leaves them out of the sum and adds new ones", async () => {
    backend.types[0].properties.push({ id: "part", name: "Part of", kind: "relation", options: [], target: "task" });
    const main = backend.add("Degree", "", { type_id: "task", values: { status: "doing", effort: 24 } });
    backend.add("Coding", "", { type_id: "task", values: { status: "done", effort: 6, part: [main] } });
    backend.add("Garden", "[Task](midashi://database/tree)");
    backend.views.push({ ...backend.views[1], id: "tree-1", block_id: "tree", config: { ...backend.views[1].config, filters: [{ property: "status", op: "is", value: ["doing"] }], totals: { effort: "SUM([effort])" } } });
    show();
    await nav("All pages");
    await press("Garden");
    const table = await screen.findByRole("table");
    expect(within(table).queryByRole("button", { name: "Subrows: Degree" })).toBeNull();
    await press("Edit view");
    await press(/^Subrows by/);
    await act(async () => fireEvent.click(within(await screen.findByRole("option", { name: "Part of" })).getByRole("button")));
    await press("Save");
    const toggle = await screen.findByRole("button", { name: "Subrows: Degree" });
    expect(screen.queryByRole("button", { name: "Coding" })).toBeNull();
    await act(async () => fireEvent.click(toggle));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await screen.findByRole("button", { name: "Coding" });
    const sum = () => screen.getByRole("table").querySelector("tfoot")!.textContent;
    expect(sum()).toContain("24");
    await act(async () => fireEvent.click(toggle));
    expect(screen.queryByRole("button", { name: "Coding" })).toBeNull();
    fireEvent.contextMenu(toggle.closest("tr")!);
    await press("New subrow");
    const title = await within(screen.getByRole("table")).findByRole("textbox", { name: "Title" });
    fireEvent.change(title, { target: { value: "Theory" } });
    await act(async () => fireEvent.keyDown(title, { key: "Enter" }));
    await screen.findByRole("button", { name: "Theory" });
    expect([...backend.pages.values()].find((page) => page.title === "Theory")?.values.part).toEqual([main]);
    expect(sum()).toContain("24");
  });

  it("remembers what is folded in a table after a restart", async () => {
    backend.types[0].properties.push({ id: "part", name: "Part of", kind: "relation", options: [], target: "task" });
    const main = backend.add("Degree", "", { type_id: "task", values: { status: "doing" } });
    backend.add("Coding", "", { type_id: "task", values: { status: "doing", part: [main] } });
    backend.add("Dig", "", { type_id: "task", values: { status: "todo" } });
    backend.add("Garden", "[Task](midashi://database/tree)");
    backend.views.push({ ...backend.views[1], id: "tree-1", block_id: "tree", config: { ...backend.views[1].config, nest: "part", group: "status" } });
    const open = () => {
      window.history.replaceState(null, "");
      return show();
    };
    const first = open();
    await nav("All pages");
    await press("Garden");
    await press("Subrows: Degree");
    await press(/^To do/);
    expect(screen.queryByRole("button", { name: "Dig" })).toBeNull();
    first.unmount();
    open();
    await nav("All pages");
    await press("Garden");
    await screen.findByRole("button", { name: "Coding" });
    expect(screen.queryByRole("button", { name: "Dig" })).toBeNull();
    await press("Subrows: Degree");
    expect(screen.queryByRole("button", { name: "Coding" })).toBeNull();
  });

  it("knows all subrows as soon as they are switched on", async () => {
    backend.types[0].properties.push({ id: "part", name: "Part of", kind: "relation", options: [], target: "task" });
    const main = backend.add("Degree", "", { type_id: "task" });
    backend.add("Garden", "[Task](midashi://database/tree)");
    backend.views.push({ ...backend.views[1], id: "tree-1", block_id: "tree" });
    show();
    await nav("All pages");
    await press("Garden");
    await screen.findByRole("button", { name: "Degree" });
    backend.add("Coding", "", { type_id: "task", values: { part: [main] } });
    await act(async () => dataChanged());
    await screen.findByRole("button", { name: "Coding" });
    await press("Edit view");
    await press(/^Subrows by/);
    await act(async () => fireEvent.click(within(await screen.findByRole("option", { name: "Part of" })).getByRole("button")));
    await press("Save");
    await screen.findByRole("button", { name: "Subrows: Degree" });
    expect(screen.queryByRole("button", { name: "Coding" })).toBeNull();
  });

  it("opens a new row that would be hidden below another one", async () => {
    backend.types[0].properties.push({ id: "part", name: "Part of", kind: "relation", options: [], target: "task" });
    const main = backend.add("Degree", "", { type_id: "task", values: { status: "todo" } });
    backend.add("Coding", "", { type_id: "task", values: { status: "doing", part: [main] } });
    backend.add("Garden", "[Task](midashi://database/tree)");
    backend.views.push({ ...backend.views[1], id: "tree-1", block_id: "tree", config: { ...backend.views[1].config, nest: "part", group: "part", filters: [{ property: "status", op: "is", value: ["doing"] }] } });
    show();
    await nav("All pages");
    await press("Garden");
    await screen.findByRole("button", { name: "Coding" });
    await press("New");
    expect(await editor()).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("names a subrow only once when it is shown below two rows", async () => {
    backend.types[0].properties.push({ id: "part", name: "Part of", kind: "relation", options: [], target: "task" });
    const parents = ["Degree", "Minor"].map((title) => backend.add(title, "", { type_id: "task" }));
    backend.add("Coding", "", { type_id: "task", values: { part: parents } });
    backend.add("Garden", "[Task](midashi://database/tree)");
    backend.views.push({ ...backend.views[1], id: "tree-1", block_id: "tree", config: { ...backend.views[1].config, nest: "part" } });
    show();
    await nav("All pages");
    await press("Garden");
    await press("Subrows: Degree");
    await press("Subrows: Minor");
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("button", { name: "Coding" });
    expect(rows).toHaveLength(2);
    fireEvent.contextMenu(rows[0].closest("tr")!);
    await press("Rename");
    expect(within(table).getAllByRole("textbox", { name: "Title" })).toHaveLength(1);
  });

  it("sets up a key figure", async () => {
    backend.add("Dig", "", { type_id: "task", values: { effort: 3 } });
    backend.add("Garden", "[Task](midashi://database/kpi)");
    backend.views.push({ ...backend.views[1], id: "kpi-1", block_id: "kpi", name: "Hours", layout: "metric" });
    show();
    await nav("All pages");
    await press("Garden");
    const tile = await screen.findByRole("button", { name: /^Hours ?1$/ });
    expect(screen.queryByRole("button", { name: "New view" })).toBeNull();
    fireEvent.contextMenu(tile);
    await press("New view");
    expect(await screen.findByRole("dialog", { name: "New view" })).toBeTruthy();
    await press("Cancel");
    await press("Edit view");
    const line = await screen.findByRole("textbox", { name: /^Line below/ });
    fireEvent.change(line, { target: { value: "{su" } });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toContain("SUM(column)");
    fireEvent.keyDown(line, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.change(line, { target: { value: "{SUM([eff" } });
    fireEvent.keyDown(line, { key: "Enter" });
    expect((line as HTMLInputElement).value).toBe("{SUM([Effort]");
    fireEvent.change(line, { target: { value: "of {SUM([Nope])}" } });
    expect(await screen.findByText("There is no column [Nope]")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(line, { target: { value: "{SUM([Effort])} hours" } });
    await press("Percent");
    await press("Save");
    await screen.findByRole("button", { name: /^Hours ?100% ?3 hours$/ });
    expect(backend.views.find((view) => view.id === "kpi-1")?.config).toMatchObject({ note: "{SUM([effort])} hours", format: "percent" });
  });

  it("reads numbers the way they are shown", () => {
    expect(["1,500", "1,501.5", "1.5", "-2", "1,5", "x", ""].map(parseNumber)).toEqual([1500, 1501.5, 1.5, -2, 1.5, null, null]);
  });
});
