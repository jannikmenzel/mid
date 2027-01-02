import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dataChanged, IS_MAC, MomentProvider, saveAll, ToastProvider } from "@mid/ui";
import App from "./App";
import { textOf } from "./editor/create";
import { forgetTags } from "./lib/folderTags";
import { createBackend, type Backend } from "./test-backend";

const held = vi.hoisted(() => ({ backend: null as unknown }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (command: string, args: never) => (held.backend as Backend).invoke(command, args) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => "/notes" }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

let backend: Backend;

const start = (notes: Record<string, string>) => {
  backend = createBackend(notes);
  held.backend = backend;
  return render(
    <ToastProvider>
      <MomentProvider>
        <App />
      </MomentProvider>
    </ToastProvider>,
  );
};

beforeEach(() => {
  window.history.replaceState(null, "");
  localStorage.clear();
  forgetTags();
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const files = () => screen.findByRole("list", { name: "Files" });
const press = async (name: string) => {
  const [button] = await screen.findAllByRole("button", { name });
  await act(async () => fireEvent.click(button));
};
const open = async (name: string) => {
  const button = await within(await files()).findByRole("button", { name });
  await act(async () => fireEvent.click(button));
};
const view = async (text?: string) => {
  const element = await screen.findByRole("textbox", { name: "Note text" }, { timeout: 5000 });
  const found = EditorView.findFromDOM(element)!;
  if (text !== undefined) await waitFor(() => expect(textOf(found.state)).toBe(text));
  return found;
};
const type = async (text: string) => {
  const editor = await view();
  await act(async () => editor.dispatch({ changes: { from: editor.state.doc.length, insert: text } }));
};
const title = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Title" });
const rename = async (name: string) => {
  const field = await title();
  fireEvent.change(field, { target: { value: name } });
  await act(async () => void fireEvent.keyDown(field, { key: "Enter" }));
};

describe("Midmark", () => {
  it("writes a new note and names the file after its title", async () => {
    start({ "Garden.md": "Seeds" });
    await press("New note");
    await view("");
    await rename("Plan");
    await waitFor(() => expect(backend.files.has("Plan.md")).toBe(true));
    await view("");
    await type("Water");
    await act(async () => void (await saveAll()));
    expect([...backend.files]).toEqual([
      ["Garden.md", "Seeds"],
      ["Plan.md", "Water"],
    ]);
  });

  it("saves what was typed right before a rename under the new name", async () => {
    start({ "Garden.md": "Seeds" });
    await open("Garden");
    await view("Seeds");
    await type(" and soil");
    await rename("Yard");
    await waitFor(() => expect(backend.files.get("Yard.md")).toBe("Seeds and soil"));
    expect(backend.files.size).toBe(1);
    await view("Seeds and soil");
  });

  it("keeps the old title when the name is taken", async () => {
    start({ "Garden.md": "a", "Yard.md": "b" });
    await open("Garden");
    await view("a");
    await rename("Yard");
    expect(await screen.findByText("exists")).toBeTruthy();
    await waitFor(async () => expect((await title()).value).toBe("Garden"));
    expect(backend.files.get("Garden.md")).toBe("a");
  });

  it("shows a change from outside and asks when both sides changed", async () => {
    start({ "Garden.md": "one" });
    await open("Garden");
    await view("one");
    backend.files.set("Garden.md", "two");
    await act(async () => dataChanged());
    await view("two");
    backend.files.set("Garden.md", "theirs");
    await type(" mine");
    expect(await screen.findByRole("alert", {}, { timeout: 3000 })).toBeTruthy();
    expect(backend.files.get("Garden.md")).toBe("theirs");
    await press("Load the change");
    await view("theirs");
    expect(backend.versions.map((version) => version.text)).toContain("two mine");
  });

  it("keeps line endings", async () => {
    start({ "Garden.md": "one\r\ntwo\r\n" });
    await open("Garden");
    await view("one\r\ntwo\r\n");
    await type("three");
    await act(async () => void (await saveAll()));
    expect(backend.files.get("Garden.md")).toBe("one\r\ntwo\r\nthree");
  });

  it("keeps the cursor and the undo history when the file changes elsewhere", async () => {
    start({ "Garden.md": "one two" });
    await open("Garden");
    const editor = await view("one two");
    await act(async () => editor.dispatch({ selection: { anchor: 3 } }));
    backend.files.set("Garden.md", "one two three");
    await act(async () => dataChanged());
    expect(await view("one two three")).toBe(editor);
    expect(editor.state.selection.main.head).toBe(3);
  });

  it("drops a conflict that is settled and saves what comes after", async () => {
    start({ "Garden.md": "one" });
    await open("Garden");
    const editor = await view("one");
    backend.files.set("Garden.md", "theirs");
    await type(" mine");
    await screen.findByRole("alert", {}, { timeout: 3000 });
    await act(async () => editor.dispatch({ changes: { from: 3, to: 8 } }));
    await act(async () => dataChanged());
    await view("theirs");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await type(" and more");
    await act(async () => void (await saveAll()));
    expect(backend.files.get("Garden.md")).toBe("theirs and more");
  });

  it("keeps the text that a restored version replaces, also in a conflict", async () => {
    start({ "Garden.md": "one" });
    backend.versions.push({ id: 99, text: "old", origin: "this_device", written_at: "2026-04-01T10:00:00.000Z" });
    await open("Garden");
    await view("one");
    backend.files.set("Garden.md", "theirs");
    await type(" mine");
    await screen.findByRole("alert", {}, { timeout: 3000 });
    await act(async () => fireEvent.click(screen.getByRole("tab", { name: "History" })));
    await waitFor(() => expect(document.querySelector("section[aria-label=History] li button")).toBeTruthy());
    await act(async () => fireEvent.click(document.querySelector("section[aria-label=History] li button")!));
    await press("Restore");
    await view("old");
    expect(backend.files.get("Garden.md")).toBe("old");
    expect(backend.versions.map((version) => version.text)).toEqual(expect.arrayContaining(["one mine", "theirs"]));
  });

  it("lets you go on in the text when a click there ends the rename", async () => {
    start({ "Garden.md": "one" });
    await open("Garden");
    const before = await view("one");
    const field = await title();
    await act(async () => field.focus());
    fireEvent.change(field, { target: { value: "Yard" } });
    await act(async () => {
      before.contentDOM.focus();
      before.dispatch({ selection: { anchor: 2 } });
    });
    await waitFor(() => expect(backend.files.has("Yard.md")).toBe(true));
    await waitFor(async () => {
      const after = await view("one");
      expect(after).not.toBe(before);
      expect(after.hasFocus).toBe(true);
      expect(after.state.selection.main.head).toBe(2);
    });
  });

  it("lets nothing be typed into a note that is being renamed", async () => {
    start({ "Garden.md": "one" });
    await open("Garden");
    const editor = await view("one");
    const invoke = backend.invoke;
    let moving: Promise<void> | null = null;
    let finish = () => {};
    backend.invoke = async (command, args) => {
      if (command === "move_path") await (moving = new Promise((done) => (finish = done)));
      return invoke(command, args);
    };
    await rename("Yard");
    await waitFor(() => expect(moving).not.toBeNull());
    expect(editor.state.readOnly).toBe(true);
    await act(async () => finish());
    await waitFor(() => expect(backend.files.has("Yard.md")).toBe(true));
    await waitFor(async () => expect((await view()).state.readOnly).toBe(false));
  });

  it("offers to create a note again that is gone from the folder", async () => {
    start({ "Garden.md": "one", "Yard.md": "b" });
    await open("Garden");
    await view("one");
    backend.files.delete("Garden.md");
    await act(async () => dataChanged());
    await type(" more");
    await press("Create it again");
    await waitFor(() => expect(backend.files.get("Garden.md")).toBe("one more"));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("leaves no tab of a trashed folder behind", async () => {
    start({ "A/a.md": "a", "A/b.md": "b", "c.md": "c" });
    localStorage.clear();
    await open("c");
    await view("c");
    await press("A");
    for (const name of ["a", "b"]) {
      const row = await within(await files()).findByRole("button", { name });
      await act(async () => fireEvent.click(row, { metaKey: true }));
      await view(name);
    }
    fireEvent.contextMenu((await within(await files()).findByRole("button", { name: "A" })).parentElement!);
    await press("Move to trash");
    await press("Sure?");
    await view("c");
    expect(backend.files.size).toBe(1);
    expect(screen.queryByRole("button", { name: /^Close / })).toBeNull();
  });

  it("opens tabs, closes them and the ones of a trashed note", async () => {
    start({ "Garden.md": "a", "Yard.md": "b" });
    await open("Garden");
    await view("a");
    const yard = await within(await files()).findByRole("button", { name: "Yard" });
    await act(async () => fireEvent.click(yard, { metaKey: true }));
    await view("b");
    await press("Close Garden");
    await view("b");
    expect(screen.queryByRole("button", { name: /^Close / })).toBeNull();
    await act(async () => fireEvent.click(within(await files()).getByRole("button", { name: "Garden" }), { metaKey: true }));
    await view("a");
    await press("Close Garden");
    await view("b");
    await open("Garden");
    await view("a");
    await press("More");
    await press("Move to trash");
    await waitFor(() => expect(backend.files.has("Garden.md")).toBe(false));
    expect(await screen.findByText("No note open")).toBeTruthy();
  });

  it("goes back and forward between the notes", async () => {
    start({ "Garden.md": "a", "Yard.md": "b" });
    await open("Garden");
    await view("a");
    const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
    expect(button("Back").disabled).toBe(true);
    await open("Yard");
    await view("b");
    const shows = (name: string) => waitFor(async () => expect((await title()).value).toBe(name));
    await press("Back");
    await shows("Garden");
    expect(button("Back").disabled).toBe(true);
    await press("Forward");
    await shows("Yard");
    expect(button("Forward").disabled).toBe(true);
    await act(async () => void fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true, ctrlKey: !IS_MAC, metaKey: IS_MAC }));
    await shows("Garden");
  });

  it("formats the open note and can undo it", async () => {
    start({ "Garden.md": "# A\n\ntext\n## B" });
    await open("Garden");
    const editor = await view();
    await press("Format note");
    await waitFor(() => expect(textOf(editor.state)).toBe("# A\ntext\n\n## B\n"));
    await act(async () => void undo(editor));
    expect(textOf(editor.state)).toBe("# A\n\ntext\n## B");
  });

  it("formats the notes of a folder or all of them and keeps the text before", async () => {
    start({ "Beds/North.md": "a\n\n\nb", "Beds/Deep/East.md": "a\r\n\r\n\r\nb\r\n", "Beds/Fine.md": "a\n", "Yard.md": "a\n\n\nb" });
    await open("Beds");
    await open("North");
    const editor = await view("a\n\n\nb");
    const run = async (name: string) => {
      await act(async () => void fireEvent.keyDown(window, { key: "k", ctrlKey: !IS_MAC, metaKey: IS_MAC }));
      await act(async () => fireEvent.click(await screen.findByText(name)));
      await press("Format");
    };
    await run("Format all notes in this folder");
    await waitFor(() => expect(backend.files.get("Beds/Deep/East.md")).toBe("a\r\n\r\nb\r\n"));
    expect(textOf(editor.state)).toBe("a\n\nb\n");
    expect(await screen.findByText("Formatted notes: 2")).toBeTruthy();
    expect(backend.files.get("Yard.md")).toBe("a\n\n\nb");
    expect(backend.versions.map((version) => version.text)).toContain("a\r\n\r\n\r\nb\r\n");
    expect(backend.calls.some((call) => call.command === "save_note" && call.args.path === "Beds/Fine.md")).toBe(false);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Format" })).toBeNull());
    await run("Format all notes");
    await waitFor(() => expect(backend.files.get("Yard.md")).toBe("a\n\nb\n"));
  });

  it("opens the open note in a second tab", async () => {
    start({ "Garden.md": "a", "Yard.md": "b" });
    await open("Garden");
    await view("a");
    await press("More");
    await press("Open in new tab");
    expect(await screen.findAllByRole("button", { name: "Garden" })).toHaveLength(3);
    await open("Yard");
    await view("b");
    await press("Close Yard");
    await view("a");
    expect(screen.queryByRole("button", { name: /^Close / })).toBeNull();
  });

  it("warns about missing files before the sync takes them for deleted", async () => {
    start({ "Garden.md": "a" });
    await files();
    backend.lose(30);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await press("They were deleted");
    await waitFor(() => expect(backend.calls.some((call) => call.command === "accept_missing")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("stages, compares and commits from the sidebar and keeps what was typed", async () => {
    start({ "Garden.md": "one", "Yard.md": "b" });
    backend.track({
      upstream: true,
      ahead: 0,
      behind: 0,
      staged: [],
      changes: [
        { path: "Garden.md", kind: "changed" },
        { path: "Yard.md", kind: "untracked" },
      ],
      commits: [],
    });
    await open("Garden");
    await view("one");
    await type(" two");
    const row = (await screen.findByTitle("Garden.md")).closest("li")!;
    await act(async () => fireEvent.click(within(row).getByTitle("Garden.md")));
    expect(await screen.findByText("one two", { selector: "span" })).toBeTruthy();
    await press("Close");
    await act(async () => fireEvent.click(within(row).getByRole("button", { name: "Stage" })));
    fireEvent.change(await screen.findByRole("textbox", { name: "Commit message" }), { target: { value: "Plants" } });
    await press("Commit");
    expect(backend.calls.find((call) => call.command === "git_commit")?.args).toEqual({ message: "Plants" });
    expect(backend.files.get("Garden.md")).toBe("one two");
    expect(await screen.findByText("Plants")).toBeTruthy();
    expect(screen.queryByTitle("Garden.md")).toBeNull();
    expect(screen.getByTitle("Yard.md")).toBeTruthy();
  });

  it("has the usual commit message in the field", async () => {
    start({ "Garden.md": "a" });
    backend.track({ upstream: true, ahead: 0, behind: 0, staged: [], changes: [{ path: "Garden.md", kind: "changed" }], commits: [] });
    await open("Garden");
    await view("a");
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Commit message" });
    const usual = field.value;
    expect(usual).toMatch(/^vault backup: .*\d{4}$/);
    fireEvent.change(field, { target: { value: "" } });
    expect(field.value).toBe("");
    fireEvent.blur(field);
    expect(field.value).toBe(usual);
    await press("Commit");
    expect(backend.calls.find((call) => call.command === "git_commit")?.args).toEqual({ message: usual });
  });

  it("lists tags in the sidebar and opens the last note on the next start", async () => {
    start({ "Garden.md": "#garden", "Yard.md": "b" }).unmount();
    const first = start({ "Garden.md": "#garden", "Yard.md": "b" });
    await press("garden, 1 notes");
    expect(await screen.findByRole("heading", { name: "#garden" })).toBeTruthy();
    await open("Garden");
    await view("#garden");
    first.unmount();
    window.history.replaceState(null, "");
    start({ "Garden.md": "#garden" });
    await view("#garden");
  });

  it("finds notes and inserts templates from the palette", async () => {
    start({ "Garden.md": "", "Templates/Day.md": "# {{title}}" });
    await open("Garden");
    await view("");
    await act(async () => void fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const option = (await screen.findAllByText("Day")).pop()!;
    await act(async () => fireEvent.click(option));
    await view("# Garden");
  });

  it("asks for a folder on the first start", async () => {
    start({}).unmount();
    backend.start();
    backend.close();
    render(
      <ToastProvider>
        <MomentProvider>
          <App />
        </MomentProvider>
      </ToastProvider>,
    );
    await press("Let's go");
    await press("Next");
    const done = await screen.findByRole<HTMLButtonElement>("button", { name: "Done" });
    expect(done.disabled).toBe(true);
    await press("Open vault");
    await waitFor(() => expect(done.disabled).toBe(false));
    await act(async () => fireEvent.click(done));
    await waitFor(() => expect(backend.settings().onboarded).toBe(true));
  });

  const write = async (text: string) => {
    const editor = await view();
    await act(async () => editor.dispatch({ changes: { from: editor.state.doc.length, insert: text }, userEvent: "input.type" }));
  };
  const moves = () => backend.calls.filter(({ command }) => command === "move_path").length;

  it("moves a note that gets the tag of a folder, and lets it go again", async () => {
    start({ "Garden.md": "Seeds", "Talks/x.md": "" });
    backend.sortBy([{ tag: "talk", folder: "Talks" }]);
    await open("Garden");
    await view("Seeds");
    await write(" #talk");
    await waitFor(() => expect(backend.files.get("Talks/Garden.md")).toBe("Seeds #talk"), { timeout: 3000 });
    await view("Seeds #talk");
    await act(async () => void (await rename("Yard")));
    await waitFor(() => expect(backend.files.has("Talks/Yard.md")).toBe(true));
    await view("Seeds #talk");
    await write(" more");
    await act(async () => void (await new Promise((done) => setTimeout(done, 1200))));
    expect(moves()).toBe(2);
  });

  it("leaves a note where it is when it already had the tag", async () => {
    start({ "Garden.md": "#talk", "Talks/x.md": "" });
    backend.sortBy([{ tag: "talk", folder: "Talks" }]);
    await open("Garden");
    await view("#talk");
    await write(" more");
    await act(async () => void (await new Promise((done) => setTimeout(done, 1200))));
    expect(moves()).toBe(0);
    expect(backend.files.get("Garden.md")).toBe("#talk more");
  });

  it("still moves a note that is left right after the tag", async () => {
    start({ "Garden.md": "Seeds", "Yard.md": "b", "Talks/x.md": "" });
    backend.sortBy([{ tag: "talk", folder: "Talks" }]);
    await open("Garden");
    await view("Seeds");
    await write(" #talk");
    await open("Yard");
    await waitFor(() => expect(backend.files.get("Talks/Garden.md")).toBe("Seeds #talk"), { timeout: 3000 });
    expect(backend.files.size).toBe(3);
  });

  it("gives a folder its tag from the menu of the folder", async () => {
    start({ "Talks/x.md": "", "Work/y.md": "", "Old.md": "a #talk", "Other.md": "#old" });
    backend.sortBy([{ tag: "old", folder: "Work" }, { tag: "talk", folder: "Work" }]);
    const folder = await within(await files()).findByRole("button", { name: "Talks" });
    fireEvent.contextMenu(folder);
    await act(async () => fireEvent.click(await screen.findByText("Folder tag")));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByPlaceholderText("Add tag…"), { target: { value: "#talk" } });
    fireEvent.blur(dialog.getByPlaceholderText("Add tag…"));
    await act(async () => fireEvent.click(dialog.getByText("Save")));
    await waitFor(() => expect(backend.calls.find(({ command }) => command === "save_folder_tags")?.args).toEqual({ rules: [{ tag: "old", folder: "Work" }, { tag: "talk", folder: "Talks" }] }));
    await waitFor(() => expect([...backend.files.keys()].sort()).toEqual(["Other.md", "Talks/Old.md", "Talks/x.md", "Work/y.md"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("names new notes from a template after the day and opens the one of today", async () => {
    start({ "Garden.md": "Seeds", "Templates/Daily.md": "# {{title}}" });
    await open("Garden");
    await view("Seeds");
    expect(screen.queryByLabelText("Title of new notes")).toBeNull();
    fireEvent.click(await within(await files()).findByRole("button", { name: "Templates" }));
    await open("Daily");
    const field = await screen.findByLabelText(/^Title of new notes/);
    fireEvent.change(field, { target: { value: "{{date}}" } });
    await act(async () => fireEvent.blur(field));
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    for (const from of ["Garden", today]) {
      await open(from);
      await act(async () => void fireEvent.keyDown(window, { key: "k", metaKey: true }));
      const option = await screen.findByText("New note with Daily");
      await act(async () => fireEvent.click(option));
      await view(`# ${today}`);
    }
    expect([...backend.files.keys()].sort()).toEqual([`${today}.md`, "Garden.md", "Templates/Daily.md"]);
  });

  it("starts a new note from a template", async () => {
    start({ "Garden.md": "Seeds", "Templates/Talk.md": "# {{title}}\n#talk" });
    await open("Garden");
    await act(async () => void fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const option = await screen.findByText("New note with Talk");
    await act(async () => fireEvent.click(option));
    await waitFor(() => expect(backend.files.get("Untitled.md")).toBe("# Untitled\n#talk"));
    await view("# Untitled\n#talk");
  });

  it("numbers new notes when the title of the template has no date", async () => {
    start({ "Garden.md": "Seeds", "Call.md": "old", "Templates/Call.md": "# {{title}}" });
    backend.nameBy([{ template: "Templates/Call.md", title: "Call" }]);
    await open("Garden");
    await act(async () => void fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const option = await screen.findByText("New note with Call");
    await act(async () => fireEvent.click(option));
    await waitFor(() => expect(backend.files.get("Call 2.md")).toBe("# Call 2"));
  });

  it("puts a new note into the folder of the tag in its template", async () => {
    start({ "Garden.md": "Seeds", "Talks/Untitled.md": "", "Templates/Talk.md": "#talk" });
    backend.sortBy([{ tag: "talk", folder: "Talks" }]);
    await open("Garden");
    await act(async () => void fireEvent.keyDown(window, { key: "k", metaKey: true }));
    const option = await screen.findByText("New note with Talk");
    await act(async () => fireEvent.click(option));
    await waitFor(() => expect(backend.files.get("Talks/Untitled 2.md")).toBe("#talk"));
  });

  it("has an own tab for LaTeX in the settings", async () => {
    start({ "Garden.md": "Seeds" });
    await press("Settings");
    fireEvent.click(await screen.findByText("LaTeX"));
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: /Short forms/ });
    expect(field.value).toContain("al \\alpha");
    fireEvent.change(field, { target: { value: "xx \\xi" } });
    await act(async () => void fireEvent.blur(field));
    await waitFor(() => expect(backend.calls.find(({ command }) => command === "save_formulas")?.args).toEqual({ formulas: { on: true, shortcuts: "xx \\xi" } }));
    fireEvent.change(field, { target: { value: "" } });
    await act(async () => void fireEvent.blur(field));
    await waitFor(() => expect(field.value).toContain("al \\alpha"));
  });

  it("keeps the text before formatting in the history", async () => {
    start({ "Garden.md": "a\n\n\nb" });
    await open("Garden");
    await view("a\n\n\nb");
    await press("Format note");
    await view("a\n\nb\n");
    expect(backend.versions.map((version) => version.text)).toContain("a\n\n\nb");
    await press("Format note");
    expect(await screen.findByText("Already formatted")).toBeTruthy();
    expect(backend.versions).toHaveLength(1);
  });

  it("does not take a slash in a name for a folder", async () => {
    start({ "Garden.md": "a" });
    await open("Garden");
    await view("a");
    await rename("Beds/Garden");
    expect(await screen.findByText("A name cannot contain a slash")).toBeTruthy();
    await waitFor(async () => expect((await title()).value).toBe("Garden"));
    await inTree("Garden", "Rename", "Beds/Garden");
    expect([...backend.files.keys()]).toEqual(["Garden.md"]);
    expect(moves()).toBe(0);
  });

  const inTree = async (name: string, item: string, value?: string) => {
    fireEvent.contextMenu((await within(await files()).findByRole("button", { name })).parentElement!);
    await act(async () => fireEvent.click(await screen.findByText(item)));
    if (value === undefined) return null;
    const field = await within(await files()).findByRole<HTMLInputElement>("textbox");
    const selected = field.value.slice(field.selectionStart!, field.selectionEnd!);
    fireEvent.change(field, { target: { value } });
    await act(async () => void fireEvent.blur(field));
    return selected;
  };

  it("keeps the ending of a renamed file", async () => {
    start({ "Garden.md": "a", "plan.v2.pdf": "x" });
    expect(await inTree("plan.v2.pdf", "Rename", "Beds 1.2")).toBe("plan.v2");
    await waitFor(() => expect(backend.files.has("Beds 1.2.pdf")).toBe(true));
    await inTree("Beds 1.2.pdf", "Rename", "Beds.png");
    await waitFor(() => expect(backend.files.has("Beds.png")).toBe(true));
  });

  it("shows a copy, a new folder and a note made from a link right away", async () => {
    start({ "Garden.md": "[[Yard]]" });
    const reloads = (command: string, before: string) => {
      const after = backend.calls.slice(backend.calls.findIndex((call) => call.command === command) + 1).map((call) => call.command);
      expect(after).toContain("get_vault");
      if (after.includes(before)) expect(after.indexOf("get_vault")).toBeLessThan(after.indexOf(before));
    };
    await inTree("Garden", "Duplicate");
    await within(await files()).findByRole("button", { name: "Garden 2" });
    await waitFor(async () => expect((await title()).value).toBe("Garden 2"));
    reloads("duplicate_note", "read_note");
    await press("notes");
    await act(async () => fireEvent.click(await screen.findByText("New folder")));
    const field = await within(await files()).findByRole("textbox");
    fireEvent.change(field, { target: { value: "Beds" } });
    await act(async () => void fireEvent.blur(field));
    await within(await files()).findByRole("button", { name: "Beds" });
    reloads("create_folder", "refresh_vault");
    await open("Garden");
    const editor = await view("[[Yard]]");
    await act(async () => void editor.contentDOM.querySelector("[data-note]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, metaKey: true })));
    await within(await files()).findByRole("button", { name: "Yard" });
    await waitFor(async () => expect((await title()).value).toBe("Yard"));
    reloads("create_note", "read_note");
    expect(screen.queryByText("This note is no longer in the vault.")).toBeNull();
  });

  it("hears no keys while it is locked or not set up", async () => {
    const show = (prepare: () => void) => {
      backend = createBackend({ "Garden.md": "a" });
      held.backend = backend;
      prepare();
      return render(
        <ToastProvider>
          <MomentProvider>
            <App />
          </MomentProvider>
        </ToastProvider>,
      );
    };
    const keys = async () => {
      for (const key of ["n", "f", "k"]) await act(async () => void fireEvent.keyDown(window, { key, ctrlKey: !IS_MAC, metaKey: IS_MAC }));
      expect(backend.files.size).toBe(1);
      expect(screen.queryByPlaceholderText("Search notes or run an action…")).toBeNull();
    };
    const first = show(() => backend.start());
    await screen.findByText("Let's go");
    await keys();
    first.unmount();
    show(() => backend.lock());
    await waitFor(() => expect(document.querySelector("input")).not.toBeNull());
    await keys();
  });
});
