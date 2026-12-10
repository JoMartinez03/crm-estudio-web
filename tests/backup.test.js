import { test } from "node:test";
import assert from "node:assert/strict";
import { makeImportSql } from "../src/backup.js";

test("a legacy backup generates an administrative import preserving the counter and history", () => {
  const backup = {
    version: 1,
    nextId: 45,
    clients: [
      {
        id: 3,
        name: "O'Brien $crm$",
        stage: "lead",
        history: [{ date: "2025-01-01", text: "Identificado" }],
      },
    ],
  };
  const sql = makeImportSql(backup);
  const [, tag, json] = sql.match(
    /select public.crm_import\((\$\w+\$)(.*)\1\);/,
  );
  assert.equal(json.includes(tag), false);
  const decoded = JSON.parse(json);
  assert.equal(decoded.nextId, 45);
  assert.deepEqual(decoded.clients[0].history, backup.clients[0].history);
  assert.equal(decoded.clients[0].name, backup.clients[0].name);
  assert.throws(
    () =>
      makeImportSql({
        ...backup,
        clients: [...backup.clients, ...backup.clients],
      }),
    /duplicado/,
  );
});
