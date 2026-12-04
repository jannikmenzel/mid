let name = "App";

export function setAppName(next: string) {
  name = next;
}

export function appName(): string {
  return name;
}
