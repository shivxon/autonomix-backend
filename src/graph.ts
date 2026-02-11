import { GraphResult, Task, TaskWithStatus } from "./types.js";

export function sanitizeDependencies(tasks: Task[]): {
  tasks: Task[];
  removedCount: number;
} {
  const ids = new Set(tasks.map((task) => task.id));
  let removedCount = 0;
  const sanitized = tasks.map((task) => {
    const uniqueDeps = new Set<string>();
    for (const dep of task.dependencies ?? []) {
      if (ids.has(dep)) {
        uniqueDeps.add(dep);
      } else {
        removedCount += 1;
      }
    }
    return {
      ...task,
      dependencies: Array.from(uniqueDeps),
    };
  });
  return { tasks: sanitized, removedCount };
}

export function findCycleNodes(tasks: Task[]): Set<string> {
  const graph = new Map<string, string[]>();
  for (const task of tasks) {
    graph.set(task.id, task.dependencies ?? []);
  }

  const color = new Map<string, number>();
  const stack: string[] = [];
  const cycleNodes = new Set<string>();

  const visit = (node: string) => {
    color.set(node, 1);
    stack.push(node);

    for (const dep of graph.get(node) ?? []) {
      if (!graph.has(dep)) {
        continue;
      }
      const depColor = color.get(dep) ?? 0;
      if (depColor === 0) {
        visit(dep);
      } else if (depColor === 1) {
        const idx = stack.lastIndexOf(dep);
        if (idx !== -1) {
          for (const cycleNode of stack.slice(idx)) {
            cycleNodes.add(cycleNode);
          }
        }
      }
    }

    stack.pop();
    color.set(node, 2);
  };

  for (const node of graph.keys()) {
    if ((color.get(node) ?? 0) === 0) {
      visit(node);
    }
  }

  return cycleNodes;
}

export function buildGraph(tasks: Task[], removedDependencies: number): GraphResult {
  const cycleNodes = findCycleNodes(tasks);
  const tasksWithStatus: TaskWithStatus[] = tasks.map((task) => ({
    ...task,
    status: cycleNodes.has(task.id) ? "Blocked/Error" : "Ready",
  }));

  return {
    tasks: tasksWithStatus,
    cycleTaskIds: Array.from(cycleNodes),
    meta: {
      totalTasks: tasksWithStatus.length,
      blockedTasks: tasksWithStatus.filter((task) => task.status !== "Ready").length,
      removedDependencies,
    },
  };
}
