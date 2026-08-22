import { MapView } from "./components/MapView";
import { Panel } from "./components/Panel";

export function App() {
  return (
    <main class="relative h-full w-full overflow-hidden bg-slate-950 text-slate-100">
      <MapView />
      <Panel />
    </main>
  );
}
