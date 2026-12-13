import { api } from "../../../convex/_generated/api";
import { clientRef, type RefValue } from "./clientRef";

const admin = api.staffLine.admin;
const self = api.staffLine.self;
const transport = api.staffLine.transport;
const agents = api.staffLine.agents;

export const staffLineRefs = {
  status: admin.status,
  setEnabled: admin.setEnabled,
  disconnect: admin.disconnect,
  linkedPeople: clientRef(admin.linkedPeople),
  unlinkMember: clientRef(admin.unlinkMember),
  connect: transport.connect,
  remove: transport.remove,
  context: self.context,
  confirmLink: self.confirmLink,
  unlink: self.unlink,
  agents: clientRef(agents.agents),
  updateAgent: clientRef(agents.updateAgent),
} as const;

export type StaffLineContext = RefValue<typeof staffLineRefs.context>;
export type StaffLineConnection = NonNullable<
  RefValue<typeof staffLineRefs.status>["connection"]
>;
export type StaffLineReplies = RefValue<typeof staffLineRefs.status>["replies"];
export type LinkedPerson = RefValue<
  typeof staffLineRefs.linkedPeople
>["people"][number];
export type StaffLineAgent = RefValue<
  typeof staffLineRefs.agents
>["agents"][number];
