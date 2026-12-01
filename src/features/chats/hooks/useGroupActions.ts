import { countBucket, getAnalyticsUserId, track } from "@/core/analytics";
import { useSessionMutation } from "@/core/useSessionMutation";
import {
  UseMutationOptions,
  useQueryClient,
} from "@tanstack/react-query";
import { chatsApi } from "../api";
import {
  AddGroupMembersDto,
  CreateGroupConversationDto,
  GroupConversationResponseDto,
  TransferGroupOwnershipDto,
  UpdateGroupConversationDto,
  UpdateGroupMemberRoleDto,
} from "../types";
import { chatsKeys } from "./chatsKeys";

export const useCreateGroup = (
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    CreateGroupConversationDto
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: async (data: CreateGroupConversationDto) => {
      const ownerId = getAnalyticsUserId();
      const group = await chatsApi.createGroup(data);
      // A group create always yields a new conversation.
      track(
        "conversation_creation_confirmed",
        {
          conversation_type: "group",
          member_count_bucket: countBucket(group.participants?.length ?? 0),
        },
        { ownerId },
      );
      return group;
    },
    onSuccess: (...args) => {
      queryClient.invalidateQueries({ queryKey: chatsKeys.list() });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useUpdateGroup = (
  conversationId: string,
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    UpdateGroupConversationDto
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: (data) => chatsApi.updateGroup(conversationId, data),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      queryClient.invalidateQueries({ queryKey: chatsKeys.list() });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useSetGroupAvatar = (
  conversationId: string,
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    { mediaId: string }
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: (data) => chatsApi.setGroupAvatar(conversationId, data),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      queryClient.invalidateQueries({ queryKey: chatsKeys.list() });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useDeleteGroup = (
  conversationId: string,
  options?: UseMutationOptions<void, Error, void>,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: () => chatsApi.deleteGroup(conversationId),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({ queryKey: chatsKeys.list() });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useAddGroupMembers = (
  conversationId: string,
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    AddGroupMembersDto
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: async (data: AddGroupMembersDto) => {
      const ownerId = getAnalyticsUserId();
      const group = await chatsApi.addGroupMembers(conversationId, data);
      track(
        "group_member_added",
        { member_count_bucket: countBucket(data.participantIds.length) },
        { ownerId },
      );
      return group;
    },
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useRemoveGroupMember = (
  conversationId: string,
  options?: UseMutationOptions<void, Error, string>,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: (memberId) =>
      chatsApi.removeGroupMember(conversationId, memberId),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useUpdateGroupMemberRole = (
  conversationId: string,
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    { memberId: string; data: UpdateGroupMemberRoleDto }
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: ({ memberId, data }) =>
      chatsApi.updateGroupMemberRole(conversationId, memberId, data),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useTransferGroupOwnership = (
  conversationId: string,
  options?: UseMutationOptions<
    GroupConversationResponseDto,
    Error,
    TransferGroupOwnershipDto
  >,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: (data) =>
      chatsApi.transferGroupOwnership(conversationId, data),
    onSuccess: (...args) => {
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};

export const useLeaveGroup = (
  conversationId: string,
  options?: UseMutationOptions<void, Error, void>,
) => {
  const queryClient = useQueryClient();
  return useSessionMutation({
    ...options,
    mutationFn: async () => {
      const ownerId = getAnalyticsUserId();
      await chatsApi.leaveGroup(conversationId);
      track("group_left", {}, { ownerId });
    },
    onSuccess: (...args) => {
      queryClient.invalidateQueries({ queryKey: chatsKeys.list() });
      queryClient.invalidateQueries({
        queryKey: chatsKeys.detail(conversationId),
      });
      if (options?.onSuccess) options.onSuccess(...args);
    },
  });
};
