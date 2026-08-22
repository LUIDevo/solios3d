import { createSignal, Show } from "solid-js";
import { MatrixMap } from "./components/MatrixMap";
import { Welcome } from "./components/Welcome";

export function App() {
  // The landing page runs first; the chosen city is pinned in the store before the
  // map mounts, so it centres on that city's data.
  const [ready, setReady] = createSignal(false);
  return (
    <main class="relative h-full w-full overflow-hidden bg-dark-ground">
      <Show when={ready()} fallback={<Welcome onDone={() => setReady(true)} />}>
        <MatrixMap />
      </Show>
    </main>
  );
}
