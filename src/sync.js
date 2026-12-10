export function synchronize(repository, { snapshot, status, failure }) {
  let stopped = false;
  let pending = false;
  let inFlight;
  let connected = false;

  function refresh() {
    if (stopped) return Promise.resolve();
    pending = true;
    inFlight ??= run().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }

  async function run() {
    while (!stopped && pending) {
      pending = false;
      status("Sincronizando…");
      try {
        const data = await repository.snapshot();
        if (stopped) return;
        snapshot(data);
        status(
          connected
            ? "Sincronizado en tiempo real"
            : "Datos actualizados · reconectando en tiempo real",
        );
      } catch (error) {
        if (stopped) return;
        status("Sin conexión con los datos");
        failure(error);
      }
    }
  }

  const unsubscribe = repository.subscribe(refresh, (event) => {
    connected = event === "SUBSCRIBED";
    if (connected) refresh();
    else if (!stopped) status("Reconectando en tiempo real…");
  });

  window.addEventListener("online", refresh);
  window.addEventListener("focus", refresh);
  const interval = setInterval(refresh, 20000);
  refresh();

  return {
    refresh,
    stop() {
      stopped = true;
      unsubscribe();
      clearInterval(interval);
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
    },
  };
}
