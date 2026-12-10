import { createClient } from "@supabase/supabase-js";
import { makeImportSql } from "./backup.js";
import { today, stages } from "./domain.js";
import { bindEditor } from "./editor.js";
import { createRepository } from "./repository.js";
import { synchronize } from "./sync.js";
import {
  $,
  addOption,
  bindView,
  download,
  exportCsv,
  notify,
  render,
} from "./view.js";
import "./style.css";

const empty = () => ({ version: 1, nextId: 1, clients: [] });
const config = import.meta.env;
const login = $("loginForm");
const loginButton = login.querySelector("button");
let data = empty();
let activeUser;
let sync;
const dataActions = ["export", "csv", "import", "new"];

function loginError(message) {
  $("loginError").textContent = message;
  $("loginError").hidden = !message;
}

function reset() {
  sync?.stop();
  sync = undefined;
  activeUser = undefined;
  data = empty();
  $("workspace").hidden = $("privateActions").hidden = true;
  $("workspace").inert = true;
  for (const id of dataActions) $(id).disabled = true;
  $("login").hidden = false;
  $("toast").hidden = true;
  $("search").value = $("filter").value = $("file").value = "";
  $("syncError").hidden = true;
  editor.clear();
  render(data);
}

function connectionError(message) {
  $("syncError").textContent = message;
  $("syncError").hidden = !message;
}

async function save(record, fields, options) {
  const session = sync;
  try {
    return await repository.save(record, fields, options);
  } finally {
    await session?.refresh();
  }
}

const editor = bindEditor({
  current: (id) => data.clients.find((record) => record.id === id),
  changes: (id) => repository.changes(id),
  save,
});

bindView({
  open: editor.open,
  async move(record, stage) {
    if (record.stage === stage) return;
    const session = sync;
    try {
      await save(record, { stage });
      if (sync === session) notify("Estado actualizado");
    } catch (error) {
      if (sync === session)
        connectionError(
          error.message === "CRM_CONFLICT"
            ? "El estado cambió en otro dispositivo. Revisá la tarjeta actual y volvé a moverla."
            : "No se pudo confirmar el cambio de estado. Revisá la conexión e intentá nuevamente.",
        );
    }
  },
});

stages.forEach(([id, label]) => addOption($("filter"), id, label));
$("new").onclick = () => editor.open();
$("csv").onclick = () => exportCsv(data);
$("export").onclick = () =>
  download(
    "CRM_copia_" + today() + ".json",
    JSON.stringify(data, null, 2),
    "application/json",
  );
$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const file = $("file").files[0];
  const session = sync;
  if (!file) return;
  try {
    if (file.size > 20 * 1024 * 1024) throw Error("Archivo demasiado grande.");
    const sql = makeImportSql(JSON.parse(await file.text()));
    if (session !== sync) return;
    download("CRM_importacion.sql", sql, "text/plain;charset=utf-8");
    notify("Script preparado para el SQL Editor de Supabase");
  } catch (error) {
    if (session === sync)
      connectionError("No se pudo preparar la importación. " + error.message);
  } finally {
    $("file").value = "";
  }
};

let repository;
if (
  config.VITE_SUPABASE_URL &&
  config.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")
) {
  try {
    start(
      createClient(
        config.VITE_SUPABASE_URL,
        config.VITE_SUPABASE_PUBLISHABLE_KEY,
      ),
    );
  } catch {
    loginError("La configuración de Supabase no es válida.");
  }
} else {
  loginError(
    "Configurá la URL y la clave publicable de Supabase para ingresar.",
  );
}

function start(client) {
  repository = createRepository(client);
  let generation = 0;

  async function closeSession() {
    generation++;
    reset();
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error)
      loginError(
        "No se pudo completar el cierre de sesión. Intentá nuevamente.",
      );
  }

  function openWorkspace(userId) {
    activeUser = userId;
    $("login").hidden = true;
    $("workspace").hidden = false;
    $("workspace").inert = false;
    $("privateActions").hidden = false;
    sync = synchronize(repository, {
      snapshot(snapshot) {
        render((data = snapshot));
        for (const id of dataActions) $(id).disabled = false;
        connectionError("");
      },
      status: (message) => {
        $("syncStatus").textContent = message;
      },
      failure(error) {
        if (error.code === "42501" || error.message === "CRM_FORBIDDEN") {
          void closeSession().then(() =>
            loginError("Esta cuenta no tiene acceso al CRM."),
          );
        } else
          connectionError(
            "No se pudieron actualizar los datos. Se reintentará automáticamente.",
          );
      },
    });
  }

  async function verify(session, check) {
    if (check !== generation || activeUser === session?.user.id) return;
    if (!session) return reset();
    reset();
    try {
      const allowed = await repository.authorized();
      if (check !== generation) return;
      if (!allowed) {
        await closeSession();
        loginError("Esta cuenta no tiene acceso al CRM.");
        return;
      }
      openWorkspace(session.user.id);
    } catch {
      if (check === generation)
        loginError("No se pudo verificar el acceso. Volvé a ingresar.");
    }
  }

  client.auth.onAuthStateChange((_event, session) => {
    const check = ++generation;
    if (!session || (activeUser && activeUser !== session.user.id)) reset();
    if (session) setTimeout(() => void verify(session, check), 0);
  });
  loginButton.disabled = false;
  login.onsubmit = async (event) => {
    event.preventDefault();
    loginButton.disabled = true;
    loginError("");
    const fields = new FormData(login);
    try {
      const { error } = await client.auth.signInWithPassword({
        email: fields.get("email").trim(),
        password: fields.get("password"),
      });
      if (error) throw error;
      login.reset();
    } catch {
      loginError(
        "No se pudo iniciar sesión. Revisá el correo, la contraseña y la conexión.",
      );
    } finally {
      loginButton.disabled = false;
    }
  };
  $("logout").onclick = () => {
    loginError("");
    void closeSession();
  };
}
