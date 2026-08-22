import { onMount } from "solid-js";
import { MatrixMap } from "./components/MatrixMap";
import { matrix } from "./store/matrix-store";

// Stripped back to the map while it is the thing being worked on. Header, Rail,
// Drawer, Legend and CellCard still exist under src/components and still compile;
// they are simply not mounted.
export function App() {
  onMount(() => void matrix.run());

  return (
    <main class="relative h-full w-full overflow-hidden bg-dark-ground">
      <MatrixMap />
    </main>
  );
}
