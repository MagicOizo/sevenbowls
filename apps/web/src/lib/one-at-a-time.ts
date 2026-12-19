/**
 * Makes calls of `work` that overlap share one run, also across the tabs of
 * this browser where it has the Web Locks API (only over https and on
 * localhost): there they take turns.
 *
 * For renewing a session. A refresh token works once; shown a second time it
 * looks stolen, and the API ends every session of the member. Several calls
 * answered 401 together must therefore not each renew it (fixed in Slice 20).
 */
export function oneAtATime<T>(lockName: string, work: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  return () => {
    if (running) return running;
    // Undefined without a secure context, whatever the DOM types say.
    const locks = navigator.locks as LockManager | undefined;
    const run: Promise<T> = (locks ? locks.request(lockName, work) : work()).finally(() => {
      if (running === run) running = null;
    });
    running = run;
    return run;
  };
}
