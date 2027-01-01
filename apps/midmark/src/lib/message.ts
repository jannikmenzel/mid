import { fillTemplate } from "./template";

export const usualMessage = () => fillTemplate("vault backup: {{date:dddd, DD. MMMM YYYY}}", "");
