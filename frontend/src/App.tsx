import { MatrixMap } from "./components/MatrixMap";

// Stripped back to the map while it is the thing being worked on. Header, Rail,
// Drawer, Legend and CellCard still exist under src/components and still compile;
// they are simply not mounted.
export function App() {
  // The map drives the first fetch once it knows its own viewport.
  return (
    <main class="relative h-full w-full overflow-hidden bg-dark-ground">
      <MatrixMap />
    </main>
  );
}
