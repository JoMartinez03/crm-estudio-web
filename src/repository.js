export function createRepository(client) {
  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  }

  return {
    authorized: () => rpc("crm_authorized"),
    snapshot: () => rpc("crm_snapshot"),
    save(record, payload, { remove = false, requestId = null } = {}) {
      return rpc("crm_write", {
        target_id: record?.id ?? null,
        expected_version: record?.version ?? null,
        payload,
        remove_record: remove,
        request_id: requestId,
      });
    },
    async changes(id) {
      const { data, error } = await client
        .from("crm_changes")
        .select("version,action,changed_at,changed_by,previous_fields,fields")
        .eq("client_id", id)
        .order("version", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data;
    },
    subscribe(onChange, onStatus) {
      const channel = client
        .channel("crm-clients")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "crm_clients" },
          onChange,
        )
        .subscribe(onStatus);
      return () => void client.removeChannel(channel);
    },
  };
}
