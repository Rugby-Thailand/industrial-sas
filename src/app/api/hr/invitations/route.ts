import { auth, clerkClient } from "@clerk/nextjs/server";
import { fetchMutation, fetchQuery } from "convex/nextjs";

import { invitationRefs } from "@/lib/convex/invitationApi";
import { createInvitationHandler } from "@/lib/invitations/handler";
import { ROUTES } from "@/lib/navigation";

import {
  INVITATION_DAYS,
  INVITATION_METADATA_KEY,
} from "../../../../../convex/model/hr/invitation";

export const runtime = "nodejs";

export const POST = createInvitationHandler({
  authenticate: async () => {
    const session = await auth();
    return session.userId && session.orgId
      ? session.getToken({ template: "convex" })
      : null;
  },
  convex: (token) => ({
    begin: (args) => fetchMutation(invitationRefs.begin, args, { token }),
    open: (args) => fetchQuery(invitationRefs.open, args, { token }),
    settle: (args) => fetchMutation(invitationRefs.settle, args, { token }),
  }),
  clerk: {
    create: async ({ organizationId, email, invitation, redirectUrl }) => {
      const { organizations } = await clerkClient();
      return await organizations.createOrganizationInvitation({
        organizationId,
        emailAddress: email,
        role: "org:member",
        publicMetadata: { [INVITATION_METADATA_KEY]: invitation },
        redirectUrl,
        expiresInDays: INVITATION_DAYS,
      });
    },
    find: async (organizationId, invitation) => {
      const { organizations } = await clerkClient();
      const { data } = await organizations.getOrganizationInvitationList({
        organizationId,
        status: ["pending", "accepted"],
        limit: 100,
      });
      return data.find(
        ({ publicMetadata }) =>
          publicMetadata[INVITATION_METADATA_KEY] === invitation,
      );
    },
    status: async (organizationId, invitationId) => {
      const { organizations } = await clerkClient();
      return (
        await organizations.getOrganizationInvitation({
          organizationId,
          invitationId,
        })
      ).status;
    },
    revoke: async (organizationId, invitationId) => {
      const { organizations } = await clerkClient();
      await organizations.revokeOrganizationInvitation({
        organizationId,
        invitationId,
      });
    },
  },
  signInUrl: (request, locale) =>
    new URL(
      `/${locale}${ROUTES.signIn}`,
      process.env.NEXT_PUBLIC_APP_URL ?? request.url,
    ).href,
});
