import { createSignal, Show } from "solid-js";
import { CellCard } from "./components/CellCard";
import { Drawer } from "./components/Drawer";
import { Legend } from "./components/Legend";
import { MatrixMap } from "./components/MatrixMap";
import { Rail } from "./components/Rail";
import { Welcome } from "./components/Welcome";

export function App() {
  // The landing page runs first; the chosen city is pinned in the store before the
  // map mounts, so it centres on that city's data.
  const [ready, setReady] = createSignal(false);
  return (
    <main class="relative h-full w-full overflow-hidden bg-dark-ground">
      <Show when={ready()} fallback={<Welcome onDone={() => setReady(true)} />}>
        {/* The map is the page; everything else floats over it. */}
        <MatrixMap />
        <Rail />
        <Drawer />
        <Legend />
        <CellCard />
      </Show>
    </main>
  );
}
