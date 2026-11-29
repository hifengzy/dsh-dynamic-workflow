/** Shared vocabulary of the engine: scripts, diagnostics, manifests and runs. */
export function emptyManifest() {
    return { phases: [], edges: [], commands: [], artifacts: [], holes: [], agents: [], models: [] };
}
