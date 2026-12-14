import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ContentItem } from "@outpost/shared";
import { useAuth } from "./authContext.js";
import {
  createContent,
  listContent,
  listContentVersions,
  transitionContent,
  updateContent,
  type ContentListFilter,
  type ContentTransition,
} from "./contentApi.js";

function useToken(): string {
  const { session } = useAuth();
  return session?.access_token ?? "";
}

export function contentQueryKey(token: string, filter: ContentListFilter) {
  return ["content", token, "list", filter] as const;
}

export function useContentList(filter: ContentListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: contentQueryKey(token, filter),
    queryFn: () => listContent(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useContentVersions(contentId: string | null) {
  const token = useToken();
  return useQuery({
    queryKey: ["content", token, "versions", contentId] as const,
    queryFn: () => listContentVersions(token, contentId ?? ""),
    enabled: token !== "" && contentId !== null,
    retry: false,
  });
}

function useInvalidateContent() {
  const token = useToken();
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["content", token] });
}

export function useCreateContent() {
  const token = useToken();
  const invalidate = useInvalidateContent();
  return useMutation<ContentItem, unknown, Record<string, unknown>>({
    mutationFn: (payload) => createContent(token, payload),
    onSuccess: invalidate,
  });
}

export function useUpdateContent() {
  const token = useToken();
  const invalidate = useInvalidateContent();
  return useMutation<ContentItem, unknown, { id: string; payload: Record<string, unknown> }>({
    mutationFn: ({ id, payload }) => updateContent(token, id, payload),
    onSuccess: invalidate,
  });
}

export function useContentTransition() {
  const token = useToken();
  const invalidate = useInvalidateContent();
  return useMutation<ContentItem, unknown, { id: string; action: ContentTransition }>({
    mutationFn: ({ id, action }) => transitionContent(token, id, action),
    onSuccess: invalidate,
  });
}
