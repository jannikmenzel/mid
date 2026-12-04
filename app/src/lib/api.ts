import { invoke } from "@tauri-apps/api/core";

export interface Note {
  id: number;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface NoteInput {
  id: number | null;
  title: string;
  body: string;
}

export const notes = {
  list: (search: string | null = null) => invoke<Note[]>("list_notes", { search }),
  save: (input: NoteInput) => invoke<number>("save_note", { input }),
  remove: (id: number) => invoke<void>("delete_note", { id }),
};
