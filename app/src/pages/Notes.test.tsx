import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Note, NoteInput } from "../lib/api";
import { AppContext, type AppContextValue } from "../lib/app";
import NotesPage from "./Notes";

const store = vi.hoisted(() => ({ notes: [] as Note[], saved: [] as NoteInput[] }));

vi.mock("../lib/api", () => ({
  notes: {
    list: (search: string | null) => Promise.resolve(store.notes.filter((n) => !search || n.title.toLowerCase().includes(search.toLowerCase()))),
    save: (input: NoteInput) => {
      store.saved.push(input);
      return Promise.resolve(1);
    },
    remove: () => Promise.resolve(),
  },
}));

const context: AppContextValue = {
  route: "notes",
  params: {},
  go: () => {},
  settings: { language: "en", check_updates: false, onboarded: true },
  updateSettings: () => Promise.resolve(),
};

const renderPage = () =>
  render(
    <AppContext.Provider value={context}>
      <NotesPage />
    </AppContext.Provider>,
  );

const note = (id: number, title: string): Note => ({ id, title, body: "", created_at: "2026-01-02T10:00:00Z", updated_at: "2026-01-02T10:00:00Z" });

describe("NotesPage", () => {
  beforeEach(() => {
    store.notes = [];
    store.saved = [];
  });

  it("shows an empty state without notes", async () => {
    renderPage();
    expect(await screen.findByText("No notes yet")).toBeTruthy();
  });

  it("lists notes", async () => {
    store.notes = [note(1, "Shopping list"), note(2, "Packing list")];
    renderPage();
    expect(await screen.findByText("Shopping list")).toBeTruthy();
    expect(screen.getByText("Packing list")).toBeTruthy();
  });

  it("saves a new note with a trimmed title", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByText("New note"))[0]);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "  Ideas  " } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(store.saved).toEqual([{ id: null, title: "Ideas", body: "" }]));
  });
});
