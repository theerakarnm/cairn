import type { WriterRole } from "../../shared/writer-roles";

/** The one place that says which role may call which tool. */
export const TOOL_ROLES = {
  create_project: ["front_desk"],
  create_backlog_item: ["front_desk"],
  // The front desk writes specs until a BA bot exists.
  write_spec: ["ba", "front_desk"],
  create_lane: ["coordinator"],
  claim_lane: ["engineer"],
  checkpoint: ["engineer"],
  pause_for_limit: ["engineer"],
  close_lane: ["coordinator", "engineer"],
  worktree_deleted: ["engineer"],
  create_task: ["coordinator"],
  update_task: ["coordinator"],
  open_pr: ["coordinator"],
  finish_task: ["coordinator"],
  cancel_task: ["coordinator"],
  set_checklist: ["coordinator"],
  tick_item: ["engineer"],
  raise_flag: ["front_desk", "ba", "coordinator"],
  clear_flag: ["front_desk"],
  list_projects: ["front_desk", "ba", "coordinator", "engineer"],
  get_project: ["front_desk", "ba", "coordinator", "engineer"],
  get_backlog_item: ["front_desk", "ba", "coordinator", "engineer"],
  list_lanes: ["front_desk", "ba", "coordinator", "engineer"],
  get_lane: ["front_desk", "ba", "coordinator", "engineer"],
  get_task: ["front_desk", "ba", "coordinator", "engineer"],
} as const satisfies Record<string, readonly WriterRole[]>;

export type ToolName = keyof typeof TOOL_ROLES;

function isToolName(name: string): name is ToolName {
  return name in TOOL_ROLES;
}

export const TOOL_NAMES = Object.keys(TOOL_ROLES).filter(isToolName);

export function mayCall(role: WriterRole, tool: ToolName) {
  const allowed: readonly WriterRole[] = TOOL_ROLES[tool];
  return allowed.includes(role);
}
