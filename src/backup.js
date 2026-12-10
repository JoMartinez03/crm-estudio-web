import {
  amountFields,
  dateFields,
  maxMvp,
  stages,
  textFields,
} from "./domain.js";

function copyClient(client) {
  const fields = {
    id: client.id,
    stage: client.stage,
    maintenance: client.maintenance === true,
  };
  for (const field of [...textFields, ...dateFields]) {
    fields[field] = typeof client[field] === "string" ? client[field] : "";
  }
  for (const field of amountFields) {
    fields[field] = Number(client[field] || 0);
    if (!Number.isFinite(fields[field]) || fields[field] < 0)
      throw Error("Importe inválido.");
  }
  fields.history = client.history ?? [];
  if (
    !Array.isArray(fields.history) ||
    fields.history.some(
      (entry) =>
        !entry ||
        typeof entry.date !== "string" ||
        typeof entry.text !== "string",
    )
  )
    throw Error("Historial inválido.");
  return fields;
}

export function makeImportSql(backup) {
  if (
    backup?.version !== 1 ||
    !Array.isArray(backup.clients) ||
    backup.clients.length > 10000
  ) {
    throw Error("Formato de copia no válido.");
  }
  const seen = new Set();
  let nextId = backup.nextId ?? 1;
  if (!Number.isSafeInteger(nextId) || nextId < 1)
    throw Error("Próximo MVP inválido.");
  const clients = backup.clients.map((client) => {
    if (
      !Number.isSafeInteger(client?.id) ||
      client.id < 1 ||
      client.id > maxMvp ||
      seen.has(client.id) ||
      typeof client.name !== "string" ||
      !client.name.trim() ||
      !stages.some(([stage]) => stage === client.stage)
    ) {
      throw Error("Cliente inválido o identificador duplicado.");
    }
    seen.add(client.id);
    nextId = Math.max(nextId, client.id + 1);
    return copyClient(client);
  });
  const json = JSON.stringify({ version: 1, nextId, clients });
  let tag = "$crm$";
  while (json.includes(tag)) tag = tag.replace(/\$$/, "_$");
  return "select public.crm_import(" + tag + json + tag + ");\n";
}
