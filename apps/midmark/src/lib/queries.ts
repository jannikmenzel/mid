import type { Query } from "@mid/ui";
import { api } from "./api";

export const queries = {
  vault: () => ({ key: "vault", fn: () => api.getVault() }),
  git: () => ({ key: "git", fn: () => api.gitStatus() }),
  diff: (path: string, staged: boolean) => ({ key: `diff:${staged}:${path}`, fn: () => api.gitDiff(path, staged) }),
  tags: () => ({ key: "tags", fn: () => api.listTags() }),
  tagged: (tag: string) => ({ key: `tagged:${tag}`, fn: () => api.notesWithTag(tag) }),
  folders: () => ({ key: "folders", fn: () => api.getFolders() }),
  folderTags: () => ({ key: "folder-tags", fn: () => api.getFolderTags() }),
  templateTitles: () => ({ key: "template-titles", fn: () => api.getTemplateTitles() }),
  formulas: () => ({ key: "formulas", fn: () => api.getFormulas() }),
  backlinks: (path: string) => ({ key: `backlinks:${path}`, fn: () => api.backlinks(path) }),
  versions: (path: string) => ({ key: `versions:${path}`, fn: () => api.listVersions(path) }),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;
