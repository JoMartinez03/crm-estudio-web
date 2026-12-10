import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { createServer } from "vite";

process.env.VITE_SUPABASE_URL = "https://crm-fixture.invalid";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_fixture";
const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
const url = server.resolvedUrls.local[0];
const clients = [];
const subscriptions = new Set();
const sockets = new Map();
let rejectWrite = false;
let browser;

try {
  browser = await chromium.launch();
  const desktop = await signedIn("admin@example.invalid", {
    width: 1440,
    height: 900,
  });
  const mobile = await signedIn("colleague@example.invalid", {
    width: 390,
    height: 844,
  });
  await signedIn(
    "outsider@example.invalid",
    { width: 390, height: 844 },
    false,
  );

  await Promise.all([
    create(desktop, "Estudio A"),
    create(mobile, "Estudio B"),
  ]);
  await desktop
    .getByRole("heading", { name: "Estudio B" })
    .waitFor({ timeout: 5000 });
  await mobile
    .getByRole("heading", { name: "Estudio A" })
    .waitFor({ timeout: 5000 });
  await mobile.reload();
  await mobile.getByRole("heading", { name: "Estudio A" }).waitFor();
  assert.equal(
    await mobile.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
  );

  const card = (page) =>
    page.locator("article").filter({ hasText: "Estudio A" });
  await Promise.all(
    [desktop, mobile].map((page) =>
      card(page).getByRole("button", { name: "Editar" }).click(),
    ),
  );
  await desktop.locator("[name=notes]").fill("Guardado primero");
  await desktop.getByRole("button", { name: "Guardar cliente" }).click();
  await desktop.getByText("Cliente guardado", { exact: true }).waitFor();
  await mobile.locator("[name=notes]").fill("Borrador de la otra persona");
  await mobile.getByRole("button", { name: "Guardar cliente" }).click();
  await mobile.getByText(/Otra persona modificó/).waitFor();
  assert.equal(
    await mobile.locator("[name=notes]").inputValue(),
    "Borrador de la otra persona",
  );
  await mobile.getByRole("button", { name: "Abrir versión actual" }).click();
  assert.equal(
    await mobile.locator("[name=notes]").inputValue(),
    "Guardado primero",
  );
  await mobile.getByRole("button", { name: "Cancelar" }).click();

  const proposal = (page) =>
    page.locator(".column").filter({ hasText: "Propuesta enviada" });
  await card(desktop).dragTo(proposal(desktop).locator(".colhead"));
  await proposal(mobile)
    .getByRole("heading", { name: "Estudio A" })
    .waitFor({ timeout: 5000 });
  assert.equal(
    await mobile.locator("#stats .stat").nth(1).locator("b").textContent(),
    "1",
  );
  sockets.get("colleague@example.invalid").close({ code: 1012 });
  await mobile.getByText(/Reconectando en tiempo real/).waitFor();
  await mobile
    .getByText("Sincronizado en tiempo real", { exact: true })
    .waitFor({ timeout: 8000 });
  await mobile.getByRole("button", { name: /Lista/ }).click();
  await mobile.getByRole("cell", { name: "Propuesta enviada" }).waitFor();
  await mobile
    .getByRole("row")
    .filter({ hasText: "Estudio A" })
    .getByRole("button", { name: "Editar" })
    .click();
  await mobile.getByRole("dialog").waitFor();
  await mobile.getByRole("button", { name: "Cancelar" }).click();
  await mobile.getByRole("searchbox").fill("ausente");
  await mobile.getByText("No hay clientes con estos filtros.").waitFor();

  rejectWrite = true;
  await mobile.getByRole("button", { name: /Nuevo cliente/ }).click();
  await mobile.locator("[name=name]").fill("Alta rechazada");
  await mobile.getByRole("button", { name: "Guardar cliente" }).click();
  await mobile.getByText(/No se pudo confirmar la operación/).waitFor();
  await mobile.getByRole("button", { name: "Cancelar" }).click();
  assert.equal(clients.length, 2);
  rejectWrite = false;

  const exported = JSON.parse(await download(desktop, /Copia JSON/));
  assert.equal(exported.clients.length, 2);
  assert.match(await download(desktop, /CSV/), /Estudio A/);
  const prepared = desktop.waitForEvent("download");
  await desktop.locator("#file").setInputFiles({
    name: "synthetic.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(exported)),
  });
  assert.match(
    await readFile(await (await prepared).path(), "utf8"),
    /^select public\.crm_import/,
  );
  await mobile.getByRole("button", { name: "Cerrar sesión" }).click();
  await mobile.getByRole("heading", { name: "Ingresá al CRM" }).waitFor();
  await mobile.reload();
  await mobile.getByRole("heading", { name: "Ingresá al CRM" }).waitFor();
  assert.equal(await mobile.locator(".client").count(), 0);
  console.log(
    "Navegador: dos sesiones, Realtime simulado, conflicto, recarga, Kanban, lista, búsqueda, errores, exportación, importación y vista móvil.",
  );
} finally {
  await browser?.close();
  await server.close();
}

async function signedIn(email, viewport, allowed = true) {
  const context = await browser.newContext({ viewport });
  await context.route("https://crm-fixture.invalid/**", (route) =>
    respond(route, email, allowed),
  );
  await context.routeWebSocket("wss://crm-fixture.invalid/**", (socket) => {
    sockets.set(email, socket);
    simulateRealtime(socket);
  });
  const page = await context.newPage();
  await page.goto(url);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill("synthetic-password");
  await page.getByRole("button", { name: "Ingresar" }).click();
  if (allowed)
    await page
      .getByText("Sincronizado en tiempo real", { exact: true })
      .waitFor();
  else await page.getByText("Esta cuenta no tiene acceso al CRM.").waitFor();
  return page;
}

async function create(page, name) {
  await page.getByRole("button", { name: /Nuevo cliente/ }).click();
  await page.locator("[name=name]").fill(name);
  await page.getByRole("button", { name: "Guardar cliente" }).click();
  await page.getByRole("heading", { name }).waitFor();
}

async function download(page, button) {
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: button }).click();
  return readFile(await (await pending).path(), "utf8");
}

function simulateRealtime(socket) {
  let subscription;
  socket.onMessage((raw) => {
    const [join, ref, topic, event, payload] = JSON.parse(raw);
    const response =
      event === "phx_join"
        ? {
            postgres_changes: payload.config.postgres_changes.map(
              (binding) => ({ ...binding, id: 1 }),
            ),
          }
        : {};
    if (event === "phx_join") {
      subscription = (type) =>
        socket.send(
          JSON.stringify([
            join,
            null,
            topic,
            "postgres_changes",
            {
              ids: [1],
              data: {
                type,
                schema: "public",
                table: "crm_clients",
                record: {},
                columns: [],
              },
            },
          ]),
        );
      subscriptions.add(subscription);
    }
    if (event === "phx_leave") subscriptions.delete(subscription);
    socket.send(
      JSON.stringify([
        join,
        ref,
        topic,
        "phx_reply",
        { status: "ok", response },
      ]),
    );
  });
  socket.onClose(() => subscriptions.delete(subscription));
}

function respond(route, email, allowed) {
  const endpoint = new URL(route.request().url()).pathname.split("/").at(-1);
  const user = { id: email, email };
  const answer = (json, status = 200) =>
    route.fulfill({
      status,
      json,
      headers: { "access-control-allow-origin": "*" },
    });
  if (endpoint === "token") {
    const claims = Buffer.from(
      JSON.stringify({ sub: email, exp: Math.floor(Date.now() / 1000) + 3600 }),
    ).toString("base64url");
    return answer({
      user,
      access_token: "eyJhbGciOiJIUzI1NiJ9." + claims + ".mock",
      refresh_token: "fixture",
      expires_in: 3600,
      token_type: "bearer",
    });
  }
  if (endpoint === "user") return answer(user);
  if (endpoint === "logout") return answer({});
  if (endpoint === "crm_authorized") return answer(allowed);
  if (endpoint === "crm_changes") return answer([]);
  if (endpoint === "crm_snapshot")
    return answer({ version: 1, nextId: clients.length + 1, clients });
  if (endpoint !== "crm_write") return answer({}, 404);
  if (rejectWrite) return answer({ message: "Fixture unavailable" }, 503);
  const { target_id, expected_version, payload } = route
    .request()
    .postDataJSON();
  const index = clients.findIndex((client) => client.id === target_id);
  if (index >= 0 && clients[index].version !== expected_version) {
    return answer({ message: "CRM_CONFLICT", code: "40001" }, 409);
  }
  const id = target_id ?? clients.length + 1;
  if (index >= 0)
    clients[index] = {
      ...clients[index],
      ...payload,
      version: expected_version + 1,
    };
  else clients.push({ ...payload, id, history: [], version: 1 });
  for (const send of subscriptions) send(index >= 0 ? "UPDATE" : "INSERT");
  return answer(id);
}
