/** Serialize production load/save/job patches per scriptId. Survive HMR so remounts stay ordered. */
const QUEUE_KEY = "__minimalistProductionWriteQueues";

function scriptQueues() {
    const scope = globalThis as typeof globalThis & { [QUEUE_KEY]?: Map<string, Promise<unknown>> };
    if (!scope[QUEUE_KEY]) scope[QUEUE_KEY] = new Map();
    return scope[QUEUE_KEY];
}

export function enqueueProductionWrite<T>(scriptId: string, task: () => Promise<T>): Promise<T> {
    const key = scriptId.trim();
    if (!key) return task();
    const queues = scriptQueues();
    const previous = queues.get(key) || Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    queues.set(
        key,
        next.then(
            () => undefined,
            () => undefined,
        ),
    );
    return next;
}
