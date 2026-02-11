const logQueue = (message: string, meta?: Record<string, unknown>) => {
  const stamp = new Date().toISOString();
  if (meta) {
    console.log(`[${stamp}] QUEUE ${message}`, meta);
  } else {
    console.log(`[${stamp}] QUEUE ${message}`);
  }
};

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
        logQueue("dequeued job", { jobId, pending: queue.length });
        await handler(jobId);
        logQueue("finished job", { jobId });
      }
    } finally {
      running = false;
    }
  };

  return (jobId: string) => {
    queue.push(jobId);
    logQueue("queued job", { jobId, pending: queue.length });
    void run();
  };
}
