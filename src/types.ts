export type Priority = "high" | "medium" | "low";

export interface Task {
  id: string;
  description: string;
  priority: Priority;
  dependencies: string[];
}

export type TaskStatus = "Ready" | "Blocked/Error";

export interface TaskWithStatus extends Task {
  status: TaskStatus;
}

export interface GraphResult {
  tasks: TaskWithStatus[];
  cycleTaskIds: string[];
  meta: {
    totalTasks: number;
    blockedTasks: number;
    removedDependencies: number;
  };
}
