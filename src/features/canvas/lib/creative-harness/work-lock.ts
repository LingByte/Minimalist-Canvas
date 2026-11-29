const locks = new Map<string, Promise<void>>();

/** Serialize harness mutations per project+work key. */
export async function withWorkLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    const tail = prev.then(() => gate);
    locks.set(
        key,
        tail.catch(() => undefined).then(() => undefined),
    );
    await prev;
    try {
        return await fn();
    } finally {
        release();
        if (locks.get(key) === tail) locks.delete(key);
    }
}
