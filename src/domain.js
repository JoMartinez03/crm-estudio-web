export const stages = [
  ["lead", "Identificado", "#8799a9"],
  ["dev", "En desarrollo", "#7c88d1"],
  ["ready", "MVP listo", "#44a1b7"],
  ["sent", "Propuesta enviada", "#d5a34d"],
  ["negotiation", "En negociación", "#d78253"],
  ["won", "Cliente confirmado", "#2d9b7d"],
  ["lost", "No concretado", "#b17b85"],
];
export const textFields = [
  "name",
  "sector",
  "city",
  "contact",
  "phone",
  "social",
  "type",
  "url",
  "notes",
];
export const dateFields = ["sent", "follow"];
export const amountFields = ["price", "paid", "monthly"];
export const maxMvp = 9007199254740990;

export function safeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
}
