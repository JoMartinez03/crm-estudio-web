import {
  amountFields,
  dateFields,
  safeUrl,
  stages,
  textFields,
} from "./domain.js";
import { $, addOption, code, el, fmt, notify, types } from "./view.js";

const form = $("form");
const dialog = $("dialog");
const initial = {
  name: "",
  stage: "lead",
  type: types[0][0],
  price: 200,
  paid: 0,
  monthly: 20,
  history: [],
};
const labels = {
  created: "Alta",
  updated: "Edición",
  deleted: "Eliminación",
  imported: "Importación",
};

export function bindEditor({ current, changes, save }) {
  let record;
  let requestId;
  let submitting = false;
  const type = $("type");
  const submit = form.querySelector("[type=submit]");
  const destroy = $("delete");
  const message = $("formError");

  stages.forEach(([id, label]) => addOption($("stage"), id, label));
  types.forEach(([label]) => addOption(type, label, label));
  type.onchange = () => {
    const preset = types.find(([label]) => label === type.value);
    if (!preset) return;
    form.elements.price.value = preset[1];
    form.elements.monthly.value = preset[2];
  };

  async function showChanges(selected) {
    if (!selected) return;
    try {
      const entries = await changes(selected.id);
      if (!dialog.open || record !== selected) return;
      $("changes").replaceChildren(
        ...entries.map((entry) => {
          const timestamp = new Date(entry.changed_at).toLocaleString("es-AR");
          const fields = Object.keys(entry.fields).filter(
            (key) =>
              entry.previous_fields &&
              entry.previous_fields[key] !== entry.fields[key],
          );
          return el(
            "div",
            [
              timestamp,
              labels[entry.action],
              entry.changed_by ?? "Administración",
              fields.map((key) => fieldLabels[key] ?? key).join(", "),
            ]
              .filter(Boolean)
              .join(" · "),
          );
        }),
      );
    } catch {
      if (dialog.open && record === selected)
        $("changes").textContent = "No se pudo consultar el historial.";
    }
  }

  function open(id) {
    record = current(id);
    if (id != null && !record) return;
    requestId = record ? null : crypto.randomUUID();
    const client = record ?? initial;
    form.reset();
    for (const option of type.querySelectorAll("[data-legacy]"))
      option.remove();
    if (
      client.type &&
      !Array.from(type.options).some((option) => option.value === client.type)
    ) {
      addOption(type, client.type, client.type);
      type.lastElementChild.dataset.legacy = "";
    }
    if (!client.type && record) {
      addOption(type, "", "Sin tipo");
      type.lastElementChild.dataset.legacy = "";
    }
    for (const [key, value] of Object.entries(client)) {
      const input = form.elements.namedItem(key);
      if (!input) continue;
      if (input.type === "checkbox") input.checked = value;
      else input.value = value;
    }
    $("modalTitle").textContent = record?.name ?? "Nuevo cliente";
    $("modalId").textContent = record
      ? code(record.id)
      : "El MVP se asigna al guardar";
    destroy.hidden = !record;
    message.hidden = true;
    $("historyBox").hidden = !client.history.length;
    $("history").replaceChildren(
      ...client.history
        .slice()
        .reverse()
        .map((entry) => el("div", fmt(entry.date) + " · " + entry.text)),
    );
    $("changesBox").hidden = !record;
    $("changesBox").open = false;
    $("changes").textContent = "Cargando…";
    if (!dialog.open) dialog.showModal();
    void showChanges(record);
  }

  async function write(payload, remove) {
    if (submitting) return;
    submitting = submit.disabled = destroy.disabled = true;
    message.hidden = true;
    const stillEditing = requestId ?? record;
    try {
      await save(record, payload, { remove, requestId });
      if (dialog.open && stillEditing === (requestId ?? record)) {
        dialog.close();
        notify(remove ? "Cliente eliminado" : "Cliente guardado");
      }
    } catch (error) {
      if (!dialog.open || stillEditing !== (requestId ?? record)) return;
      const conflict = error.message === "CRM_CONFLICT";
      message.textContent = conflict
        ? "Otra persona modificó o eliminó este registro. Tus cambios siguen en la ficha. Copiá lo que necesites antes de abrir la versión actual."
        : "No se pudo confirmar la operación. Revisá la conexión o los datos e intentá nuevamente.";
      if (conflict) {
        const reload = el("button", "Abrir versión actual", "small");
        reload.type = "button";
        reload.onclick = () => {
          if (current(record.id)) open(record.id);
          else dialog.close();
        };
        message.append(" ", reload);
      }
      message.hidden = false;
    } finally {
      submitting = submit.disabled = destroy.disabled = false;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const payload = readForm();
    if (!payload.name) return form.elements.name.focus();
    if (payload.url && !safeUrl(payload.url)) {
      message.textContent = "El enlace debe comenzar con https:// o http://.";
      message.hidden = false;
      return;
    }
    void write(payload, false);
  };
  destroy.onclick = () => {
    if (
      record &&
      confirm(
        "¿Eliminar " + record.name + "? Su número de MVP no se reutilizará.",
      )
    )
      void write({}, true);
  };
  for (const id of ["close", "cancel"])
    $(id).onclick = () => {
      if (!submitting) dialog.close();
    };
  dialog.addEventListener("cancel", (event) => {
    if (submitting) event.preventDefault();
  });

  function clear() {
    dialog.close();
    form.reset();
    record = requestId = undefined;
    for (const id of [
      "modalTitle",
      "modalId",
      "history",
      "changes",
      "formError",
    ])
      $(id).replaceChildren();
  }

  return { open, clear };
}

const fieldLabels = Object.fromEntries(
  [...form.querySelectorAll(".field, .check")].map((label) => [
    label.querySelector("[name]").name,
    label.firstChild.textContent.trim() || label.textContent.trim(),
  ]),
);

function readForm() {
  const data = new FormData(form);
  const fields = { maintenance: data.has("maintenance") };
  for (const key of [...textFields, ...dateFields, "stage"])
    fields[key] = String(data.get(key) || "").trim();
  for (const key of amountFields) fields[key] = Number(data.get(key) || 0);
  return fields;
}
