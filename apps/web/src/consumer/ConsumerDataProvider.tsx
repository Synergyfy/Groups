import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Group,
  GroupAccessType,
  GroupStatus,
  GroupType,
  GroupVisibility,
  InteractionLevel,
  Invitation,
  InvitationStatus,
} from "../domain/types";
import {
  consumerApi,
  type ConsumerGroupResponse,
  type ConsumerInvitationResponse,
  type ConsumerProfile,
} from "./consumerApi";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../app/api";
import { clearAuthSession, loginPathForRole } from "../app/authSession";
import { useDashboardAccess } from "../dashboard-access/DashboardAccessProvider";

/** Where a visitor whose session died is sent to sign in again. */
function loginTarget(): string {
  const next = `${window.location.pathname}${window.location.search}`;
  return `${loginPathForRole("consumer")}?next=${encodeURIComponent(next)}`;
}

interface ConsumerData {
  profile: ConsumerProfile | null;
  groups: Group[];
  invitations: Invitation[];
  explore: Group[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  join: (id: string) => Promise<void>;
  leave: (id: string) => Promise<void>;
  respond: (id: string, accept: boolean) => Promise<void>;
}

const ConsumerDataContext = createContext<ConsumerData | null>(null);

function groupFromApi(
  group: ConsumerGroupResponse,
  memberIds: string[] = [],
): Group {
  return {
    id: group.id,
    name: group.name,
    type: (group.type as GroupType) || "Other",
    source: "user-created",
    purpose: group.purpose || group.description || "",
    ownerId: group.ownerId ?? "",
    ownerName: group.ownerName ?? "",
    memberIds,
    memberCount: group.memberCount,
    location: {
      city: group.city ?? undefined,
      localArea: group.localArea ?? undefined,
    },
    requiredSize: group.requiredSize ?? undefined,
    status: (group.status as GroupStatus) || "Active",
    accessType: (group.accessType as GroupAccessType) || "open",
    visibility: (group.directoryVisibility as GroupVisibility) ?? undefined,
    interactionLevel: (group.interactionLevel as InteractionLevel) ?? undefined,
    pricing: (group.pricing as "free" | "paid" | undefined) ?? "free",
    requiredPlanIds: group.requiredPlanIds ?? [],
    contribution: group.contribution ?? undefined,
    contributionMinor: group.contributionMinor ?? undefined,
    contributionFrequency:
      (group.contributionFrequency as Group["contributionFrequency"]) ??
      undefined,
    createdAt: group.createdAt,
    isMember: Boolean(group.membership),
    role: group.membership?.role === "owner" ? "owner" : group.membership ? "member" : "none",
  };
}

function invitationFromApi(invitation: ConsumerInvitationResponse): Invitation {
  return {
    id: invitation.id,
    groupId: invitation.groupId ?? undefined,
    circleId: invitation.circleId ?? undefined,
    direction: invitation.direction === "incoming" ? "incoming" : "outgoing",
    kind: invitation.kind === "request" ? "request" : "invite",
    inviteeId: invitation.inviteeId ?? undefined,
    inviteeName: invitation.inviteeName,
    inviteeEmail: invitation.inviteeEmail ?? undefined,
    inviteePhone: invitation.inviteePhone ?? undefined,
    inviteeRole:
      invitation.inviteeRole === "business-invitee" || invitation.inviteeRole === "consumer"
        ? invitation.inviteeRole
        : undefined,
    invitedById: invitation.invitedById,
    invitedByName: invitation.invitedByName,
    status: (invitation.status as InvitationStatus) || "pending",
    createdAt: invitation.createdAt,
    respondedAt: invitation.respondedAt ?? undefined,
    groupName: invitation.groupName ?? undefined,
    circleName: invitation.circleName ?? undefined,
    circleBusinessName: invitation.circleBusinessName ?? undefined,
  };
}

export function ConsumerDataProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<ConsumerProfile | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [explore, setExplore] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const redirectingToLogin = useRef(false);
  const access = useDashboardAccess();
  const snapshotVersion = access.snapshot?.version ?? 0;
  const canAccessRef = useRef(access.canAccessPage);
  useEffect(() => {
    canAccessRef.current = access.canAccessPage;
  }, [access.canAccessPage]);

  const refresh = useCallback(async () => {
    try {
      const dashboard = await consumerApi.dashboard();
      const nextGroups = dashboard.groups.map((group) =>
        groupFromApi(group, group.membership ? [group.membership.memberId] : []),
      );
      let discovered: ConsumerGroupResponse[] = [];
      if (canAccessRef.current("consumer.discover")) {
        try {
          discovered = await consumerApi.explore();
        } catch {
          // Discovery is supplementary; keep the dashboard usable if it fails.
        }
      }
      setProfile(dashboard.profile);
      setGroups(nextGroups);
      setInvitations(dashboard.invitations.map(invitationFromApi));
      setExplore(
        discovered.map((group) =>
          groupFromApi(group, group.membership ? [group.membership.memberId] : []),
        ),
      );
      setError(null);
      redirectingToLogin.current = false;
    } catch (cause) {
      // The http-only session cookie can expire while the client still holds a
      // stored login. Clear it and send the visitor back to the login page.
      if (cause instanceof ApiError && cause.status === 401) {
        if (redirectingToLogin.current) return;
        redirectingToLogin.current = true;
        clearAuthSession();
        navigate(loginTarget(), { replace: true });
        return;
      }
      setError(cause instanceof Error ? cause.message : "Could not load consumer data");
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    // Initial load and reload after a committed access version change.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh, snapshotVersion]);

  const join = useCallback(
    async (id: string) => {
      await consumerApi.join(id);
      await refresh();
    },
    [refresh],
  );

  const leave = useCallback(
    async (id: string) => {
      await consumerApi.leave(id);
      await refresh();
    },
    [refresh],
  );

  const respond = useCallback(
    async (id: string, accept: boolean) => {
      await consumerApi.respondInvitation(id, accept);
      await refresh();
    },
    [refresh],
  );

  const value = useMemo(
    () => ({
      profile,
      groups,
      invitations,
      explore,
      loading,
      error,
      refresh,
      join,
      leave,
      respond,
    }),
    [profile, groups, invitations, explore, loading, error, refresh, join, leave, respond],
  );

  return <ConsumerDataContext.Provider value={value}>{children}</ConsumerDataContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useConsumerData(): ConsumerData {
  const value = useContext(ConsumerDataContext);
  if (!value) throw new Error("useConsumerData must be used within ConsumerDataProvider");
  return value;
}
