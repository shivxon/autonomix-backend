export function createQueueProcessor(handler: (jobId: string) => Promise<void>) {
  const queue: string[] = [];
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      while (queue.length > 0) {
        const jobId = queue.shift();
        if (!jobId) continue;
        await handler(jobId);
      }
    } finally {
      running = false;
    }
  };

  return (jobId: string) => {
    queue.push(jobId);
    void run();
  };
}
