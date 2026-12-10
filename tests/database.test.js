import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { makeImportSql } from "../src/backup.js";

const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const outsider = "00000000-0000-4000-8000-000000000003";

async function database(t) {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    create role authenticated;
    create role anon;
    create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create publication supabase_realtime;
    insert into auth.users values ('${alice}'), ('${bob}'), ('${outsider}');
  `);
  await db.exec(
    await readFile("supabase/migrations/202612090001_crm.sql", "utf8"),
  );
  await db.query("insert into public.crm_users values ($1), ($2)", [
    alice,
    bob,
  ]);
  return db;
}

function as(db, actor, operation, role = "authenticated") {
  return db.transaction(async (tx) => {
    await tx.exec("set local role " + role);
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [
      actor,
    ]);
    return operation(tx);
  });
}

const fields = {
  name: "Cliente sintético",
  stage: "lead",
  maintenance: false,
  sector: "",
  city: "",
  contact: "",
  phone: "",
  social: "",
  type: "",
  url: "",
  notes: "",
  price: 200,
  paid: 0,
  monthly: 20,
  sent: "",
  follow: "",
};

const write = async (tx, options = {}) => {
  const {
    id = null,
    version = null,
    payload = fields,
    remove = false,
    token = randomUUID(),
  } = options;
  const { rows } = await tx.query(
    "select public.crm_write($1,$2,$3,$4,$5) as id",
    [id, version, JSON.stringify(payload), remove, token],
  );
  return Number(rows[0].id);
};
const snapshot = async (tx) =>
  (await tx.query("select public.crm_snapshot() as data")).rows[0].data;

test("authorized colleagues share a counter, protect stale edits and retain modification history", async (t) => {
  const db = await database(t);
  const token = randomUUID();
  const [first, second] = await Promise.all([
    as(db, alice, (tx) => write(tx, { token })),
    as(db, bob, (tx) => write(tx)),
  ]);
  assert.deepEqual([first, second].sort(), [1, 2]);
  assert.equal(await as(db, alice, (tx) => write(tx, { token })), first);
  const before = await as(db, bob, snapshot);
  const original = before.clients.find((row) => row.id === first);
  await as(db, alice, (tx) =>
    write(tx, {
      id: first,
      version: original.version,
      payload: { stage: "sent" },
    }),
  );
  await assert.rejects(
    as(db, bob, (tx) =>
      write(tx, {
        id: first,
        version: original.version,
        payload: { notes: "Edición simultánea" },
      }),
    ),
    /CRM_CONFLICT/,
  );
  const after = await as(db, bob, snapshot);
  const edited = after.clients.find((row) => row.id === first);
  assert.equal(edited.stage, "sent");
  assert.match(edited.sent, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(edited.history.at(-1).text, "Propuesta enviada");
  const audit = await as(db, bob, (tx) =>
    tx.query(
      "select action, changed_by, previous_fields from public.crm_changes where client_id = $1 order by version",
      [first],
    ),
  );
  assert.deepEqual(
    audit.rows.map(({ action, changed_by }) => [action, changed_by]),
    [
      ["created", alice],
      ["updated", alice],
    ],
  );
  assert.equal(audit.rows[1].previous_fields.stage, "lead");
  await as(db, bob, (tx) =>
    write(tx, { id: first, version: edited.version, remove: true }),
  );
  assert.equal((await as(db, alice, snapshot)).clients.length, 1);
  assert.equal(await as(db, alice, (tx) => write(tx)), 3);
});

test("anonymous, unlisted and regular users cannot bypass authorization", async (t) => {
  const db = await database(t);
  await as(db, alice, (tx) => write(tx));
  await assert.rejects(as(db, "", snapshot, "anon"), /permission denied/);
  await assert.rejects(as(db, outsider, snapshot), /CRM_FORBIDDEN/);
  await assert.rejects(
    as(db, outsider, (tx) => write(tx)),
    /CRM_FORBIDDEN/,
  );
  const { rows } = await as(db, outsider, (tx) =>
    tx.query("select * from public.crm_clients"),
  );
  assert.deepEqual(rows, []);
  for (const [user, sql] of [
    [outsider, "insert into public.crm_users values ('" + outsider + "')"],
    [alice, "update public.crm_clients set version = 1"],
    [alice, "select public.crm_import('{}')"],
  ]) {
    await assert.rejects(
      as(db, user, (tx) => tx.exec(sql)),
      /permission denied/,
    );
  }
});

test("administrative imports roll back on invalid records and cannot overwrite or run twice", async (t) => {
  const db = await database(t);
  const legacy = {
    ...fields,
    id: 7,
    history: [{ date: "2025-08-06", text: "Identificado" }],
  };
  const backup = { version: 1, nextId: 35, clients: [legacy] };
  await assert.rejects(
    db.exec(
      makeImportSql({
        ...backup,
        clients: [legacy, { ...legacy, id: 8, sent: "2025-02-30" }],
      }),
    ),
    /check constraint/,
  );
  assert.deepEqual((await as(db, alice, snapshot)).clients, []);
  await db.exec(makeImportSql(backup));
  const imported = await as(db, bob, snapshot);
  assert.equal(imported.nextId, 35);
  assert.deepEqual(imported.clients, [{ ...legacy, version: 1 }]);
  await assert.rejects(
    db.exec(makeImportSql(backup)),
    /CRM_IMPORT_REQUIRES_UNUSED_DATABASE/,
  );
  assert.equal(await as(db, alice, (tx) => write(tx)), 35);
});

test("a rejected creation does not consume an MVP or appear saved", async (t) => {
  const db = await database(t);
  await assert.rejects(
    as(db, alice, (tx) => write(tx, { payload: { ...fields, price: -1 } })),
    /CRM_INVALID/,
  );
  assert.deepEqual(await as(db, alice, snapshot), {
    version: 1,
    nextId: 1,
    clients: [],
  });
  assert.equal(await as(db, bob, (tx) => write(tx)), 1);
});
