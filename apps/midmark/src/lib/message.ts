import { fillTemplate } from "./template";

const USUAL = "vault backup: {{date:dddd, DD. MMMM YYYY}}";

export const commitMessage = (template: string, folder: string) => fillTemplate(template.trim() || USUAL, folder).trim();
