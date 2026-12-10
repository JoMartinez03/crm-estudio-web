import { stages, safeUrl, today } from "./domain.js";
const types = [
  ["Landing profesional", 200, 20],
  ["Web institucional", 300, 20],
  ["Web con catálogo", 350, 30],
  ["E-commerce inicial", 400, 45],
  ["Web autoadministrable", 500, 45],
  ["Desarrollo a medida", 0, 0],
];
export const $ = (id) => document.getElementById(id);
const money = (n) =>
  "USD " + Number(n || 0).toLocaleString("es-AR", { maximumFractionDigits: 2 });
const fmt = (d) => (d ? d.split("-").reverse().join("/") : "—");
const stageInfo = (s) => stages.find((x) => x[0] === s) || stages[0];
const code = (n) => "MVP " + String(n).padStart(3, "0");
export { types, code, fmt, addOption, el };
let data,
  view = "board",
  dragId = null,
  timer,
  actions;
export function notify(msg) {
  $("toast").textContent = msg;
  $("toast").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").hidden = true), 2600);
}
function el(tag, text, cls) {
  let e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function btn(text, fn, cls = "small") {
  let e = el("button", text, cls);
  e.type = "button";
  e.addEventListener("click", fn);
  return e;
}
function link(url, text) {
  let u = safeUrl(url);
  if (!u) return null;
  let a = el("a", text, "btn small");
  a.href = u;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function addOption(sel, value, text) {
  let o = el("option", text);
  o.value = value;
  sel.append(o);
}
stages.forEach((s) => {
  addOption($("filter"), s[0], s[1]);
  addOption($("stage"), s[0], s[1]);
});
types.forEach((t) => addOption($("type"), t[0], t[0]));
function active(c) {
  return c.stage !== "won" && c.stage !== "lost";
}
function sum(arr, k) {
  return arr.reduce((a, c) => a + Number(c[k] || 0), 0);
}
function flag(c) {
  let t = today(),
    d = c.follow;
  return el(
    "span",
    d < t ? "Vencido · " + fmt(d) : d === t ? "Hoy" : "Seg. " + fmt(d),
    "flag " + (d < t ? "late" : d === t ? "today" : ""),
  );
}
export function render(snapshot = data) {
  data = snapshot;
  renderIndicators(data.clients);
  renderFollowups(data.clients);
  renderClients(data.clients);
}

function renderIndicators(cs) {
  let open = cs.filter(active),
    won = cs.filter((c) => c.stage === "won"),
    sent = cs.filter((c) => c.stage === "sent" || c.stage === "negotiation");
  $("stats").replaceChildren();
  for (let [title, value, note, good] of [
    ["Oportunidades abiertas", open.length, "Clientes potenciales", false],
    [
      "Propuestas / negociación",
      sent.length,
      "En espera o conversación",
      false,
    ],
    [
      "Pipeline estimado",
      money(sum(open, "price")),
      "No es ingreso confirmado",
      false,
    ],
    [
      "Desarrollo cobrado",
      money(sum(cs, "paid")),
      won.length + " clientes confirmados",
      true,
    ],
    [
      "Abonos contratados",
      money(
        sum(
          won.filter((c) => c.maintenance),
          "monthly",
        ),
      ) + "/mes",
      "Solo clientes confirmados",
      true,
    ],
  ]) {
    let s = el("div", null, "stat" + (good ? " good" : ""));
    s.append(el("span", title), el("b", value), el("small", note));
    $("stats").append(s);
  }
}

function renderFollowups(cs) {
  let f = cs
    .filter((c) => c.follow && c.stage !== "lost")
    .sort((a, b) => a.follow.localeCompare(b.follow));
  $("followCount").textContent = f.length + " agendados";
  $("follow").replaceChildren();
  if (!f.length)
    $("follow").append(
      el(
        "p",
        "No hay seguimientos agendados. Agregá una fecha en la ficha del cliente.",
        "muted",
      ),
    );
  f.forEach((c) => {
    let r = el("div", null, "follow-item"),
      g = el("div", null, "grow");
    g.append(
      el("strong", code(c.id) + " · " + c.name),
      el("div", stageInfo(c.stage)[1], "muted"),
    );
    r.append(
      flag(c),
      g,
      btn("Abrir ficha", () => actions.open(c.id)),
    );
    $("follow").append(r);
  });
}

function renderClients(cs) {
  let q = $("search").value.trim().toLowerCase(),
    filter = $("filter").value;
  let matches = cs.filter(
    (c) =>
      (!filter || c.stage === filter) &&
      [code(c.id), c.name, c.city, c.sector, c.contact, c.notes]
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  $("board").hidden = view !== "board";
  $("table").hidden = view !== "table";
  $("viewBoard").classList.toggle("active", view === "board");
  $("viewTable").classList.toggle("active", view === "table");
  if (view === "board") {
    $("table").replaceChildren();
    renderBoard(matches, filter);
  } else {
    $("board").replaceChildren();
    renderTable(matches);
  }
}

function renderBoard(matches, filter) {
  $("board").replaceChildren();
  for (let [id, label, color] of stages.filter(
    (s) => !filter || s[0] === filter,
  )) {
    let col = el("div", null, "column");
    let h = el("div", null, "colhead"),
      dot = el("span", null, "dot");
    dot.style.background = color;
    let group = matches.filter((c) => c.stage === id);
    h.append(dot, el("span", label), el("span", group.length, "count"));
    col.append(h);
    col.addEventListener("dragover", (e) => {
      if (dragId !== null) {
        e.preventDefault();
        col.classList.add("over");
      }
    });
    col.addEventListener("dragleave", (e) => {
      if (!col.contains(e.relatedTarget)) col.classList.remove("over");
    });
    col.addEventListener("drop", (e) => {
      e.preventDefault();
      col.classList.remove("over");
      if (dragId !== null) actions.move(dragId, id);
      dragId = null;
    });
    if (!group.length) col.append(el("div", "Sin clientes", "empty"));
    group.forEach((c) => {
      let card = el("article", null, "client");
      card.draggable = true;
      card.addEventListener("dragstart", (e) => {
        dragId = c;
        e.dataTransfer.setData("text/plain", String(c.id));
        e.dataTransfer.effectAllowed = "move";
      });
      card.addEventListener("dragend", () => {
        dragId = null;
        document
          .querySelectorAll(".over")
          .forEach((x) => x.classList.remove("over"));
      });
      card.append(
        el("div", code(c.id), "id"),
        el("h3", c.name),
        el("div", [c.sector, c.city].filter(Boolean).join(" · "), "meta"),
        el("div", money(c.price), "value"),
        el(
          "div",
          c.stage === "won"
            ? "Cobrado " + money(c.paid)
            : "Presupuesto de desarrollo",
          "meta",
        ),
      );
      if (c.follow && c.stage !== "lost") {
        let row = el("div", null, "bottom");
        row.append(flag(c));
        card.append(row);
      }
      let b = el("div", null, "bottom");
      b.append(btn("Editar", () => actions.open(c.id)));
      let a = link(c.url, "↗ Demo");
      if (a) b.append(a);
      card.append(b);
      col.append(card);
    });
    $("board").append(col);
  }
}

function renderTable(matches) {
  let table = el("table"),
    thead = el("thead"),
    tr = el("tr");
  [
    "ID / negocio",
    "Estado",
    "Presupuesto",
    "Cobrado",
    "Abono contratado",
    "Seguimiento",
    "Acciones",
  ].forEach((t) => tr.append(el("th", t)));
  thead.append(tr);
  table.append(thead);
  let body = el("tbody");
  for (let c of matches) {
    let r = el("tr"),
      name = el("td"),
      status = el("td"),
      tag = el("span", null, "status"),
      dot = el("span", null, "dot");
    dot.style.background = stageInfo(c.stage)[2];
    tag.append(dot, el("span", stageInfo(c.stage)[1]));
    status.append(tag);
    name.append(
      el("strong", code(c.id) + " · " + c.name),
      el("div", c.city, "muted"),
    );
    let actionCell = el("td");
    actionCell.append(btn("Editar", () => actions.open(c.id)));
    r.append(
      name,
      status,
      el("td", money(c.price)),
      el("td", money(c.paid)),
      el(
        "td",
        c.maintenance && c.stage === "won" ? money(c.monthly) + "/mes" : "—",
      ),
      el("td", fmt(c.follow)),
      actionCell,
    );
    body.append(r);
  }
  if (!matches.length) {
    let r = el("tr"),
      td = el("td", "No hay clientes con estos filtros.", "muted");
    td.colSpan = 7;
    r.append(td);
    body.append(r);
  }
  table.append(body);
  $("table").replaceChildren(table);
}

export function bindView(handlers) {
  actions = handlers;
  $("search").oninput = () => render();
  $("filter").onchange = () => render();
  $("viewBoard").onclick = () => {
    view = "board";
    render();
  };
  $("viewTable").onclick = () => {
    view = "table";
    render();
  };
}
export function download(name, content, mime) {
  let blob = new Blob([content], { type: mime }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function cell(v) {
  let s = String(v ?? "");
  if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
export function exportCsv(data) {
  let rows = [
    [
      "ID",
      "Negocio",
      "Rubro",
      "Localidad",
      "Contacto",
      "Teléfono",
      "Red social",
      "Estado",
      "Tipo",
      "Demo",
      "Propuesta enviada",
      "Seguimiento",
      "Presupuesto USD",
      "Cobrado USD",
      "Abono USD",
      "Abono contratado",
      "Notas",
    ],
    ...data.clients.map((c) => [
      code(c.id),
      c.name,
      c.sector,
      c.city,
      c.contact,
      c.phone,
      c.social,
      stageInfo(c.stage)[1],
      c.type,
      c.url,
      c.sent,
      c.follow,
      c.price,
      c.paid,
      c.monthly,
      c.maintenance ? "Sí" : "No",
      c.notes,
    ]),
  ];
  download(
    "CRM_clientes_" + today() + ".csv",
    "\ufeff" + rows.map((r) => r.map(cell).join(";")).join("\r\n"),
    "text/csv;charset=utf-8",
  );
}
