import type { Query } from "@mid/ui";
import { api } from "./api";

export const queries = {
  vault: () => ({ key: "vault", fn: () => api.getVault() }),
  git: () => ({ key: "git", fn: () => api.gitStatus() }),
  commitMessage: () => ({ key: "commit-message", fn: () => api.getCommitMessage() }),
  diff: (path: string, staged: boolean) => ({ key: `diff:${staged}:${path}`, fn: () => api.gitDiff(path, staged) }),
  tags: () => ({ key: "tags", fn: () => api.listTags() }),
  tagged: (tag: string) => ({ key: `tagged:${tag}`, fn: () => api.notesWithTag(tag) }),
  folders: () => ({ key: "folders", fn: () => api.getFolders() }),
  backlinks: (path: string) => ({ key: `backlinks:${path}`, fn: () => api.backlinks(path) }),
  versions: (path: string) => ({ key: `versions:${path}`, fn: () => api.listVersions(path) }),
} satisfies Record<string, (...args: never[]) => Query<unknown>>;
