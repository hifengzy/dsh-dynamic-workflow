/**
 * Which ask a workflow subagent is currently serving.
 *
 * A subagent gets one fresh child agent per ask (see harness.ts), so the child
 * id is enough to answer "which run, which subagent, which escalation budget".
 * The escalation tool looks the caller up here; anything not in the registry is
 * not a workflow ask and may not escalate.
 */
export class AskRegistry {
    byChild = new Map();
    bind(childId, binding) {
        this.byChild.set(childId, binding);
        return () => {
            if (this.byChild.get(childId) === binding)
                this.byChild.delete(childId);
        };
    }
    get(agentId) {
        return agentId === undefined ? undefined : this.byChild.get(agentId);
    }
    size() {
        return this.byChild.size;
    }
}
