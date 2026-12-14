import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CompanyMemoryEntry } from "@outpost/shared";
import { useAuth } from "./authContext.js";
import {
  createMemory,
  listMemory,
  listMemoryPaged,
  supersedeMemory,
  transitionMemory,
  updateMemory,
  type MemoryListFilter,
  type MemoryTransition,
} from "./memoryApi.js";

function useToken(): string {
  const { session } = useAuth();
  return session?.access_token ?? "";
}

export function memoryQueryKey(token: string, filter: MemoryListFilter) {
  return ["memory", token, "list", filter] as const;
}

export function useMemoryList(filter: MemoryListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: memoryQueryKey(token, filter),
    queryFn: () => listMemory(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useMemoryListPaged(filter: MemoryListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["memory", token, "list-paged", filter] as const,
    queryFn: () => listMemoryPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

function useInvalidateMemory() {
  const token = useToken();
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["memory", token] });
}

export function useCreateMemory() {
  const token = useToken();
  const invalidate = useInvalidateMemory();
  return useMutation<CompanyMemoryEntry, unknown, Record<string, unknown>>({
    mutationFn: (payload) => createMemory(token, payload),
    onSuccess: invalidate,
  });
}

export function useUpdateMemory() {
  const token = useToken();
  const invalidate = useInvalidateMemory();
  return useMutation<CompanyMemoryEntry, unknown, { id: string; payload: Record<string, unknown> }>(
    {
      mutationFn: ({ id, payload }) => updateMemory(token, id, payload),
      onSuccess: invalidate,
    },
  );
}

export function useMemoryTransition() {
  const token = useToken();
  const invalidate = useInvalidateMemory();
  return useMutation<CompanyMemoryEntry, unknown, { id: string; action: MemoryTransition }>({
    mutationFn: ({ id, action }) => transitionMemory(token, id, action),
    onSuccess: invalidate,
  });
}

export function useSupersedeMemory() {
  const token = useToken();
  const invalidate = useInvalidateMemory();
  return useMutation<CompanyMemoryEntry, unknown, { id: string; payload: Record<string, unknown> }>(
    {
      mutationFn: ({ id, payload }) => supersedeMemory(token, id, payload),
      onSuccess: invalidate,
    },
  );
}
