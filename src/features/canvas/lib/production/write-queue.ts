/** Serialize production load/save/job patches per scriptId. */
const scriptQueues = new Map<string, Promise<unknown>>();

export function enqueueProductionWrite<T>(scriptId: string, task: () => Promise<T>): Promise<T> {
    const key = scriptId.trim();
    if (!key) return task();
    const previous = scriptQueues.get(key) || Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    scriptQueues.set(
        key,
        next.then(
            () => undefined,
            () => undefined,
        ),
    );
    return next;
}
