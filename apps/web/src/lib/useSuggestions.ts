import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Suggestion } from "@outpost/shared";
import { useAuth } from "./authContext.js";
import {
  completeSuggestion,
  dismissSuggestion,
  listSuggestions,
  listSuggestionsPaged,
  refreshSuggestions,
  type SuggestionListFilter,
} from "./suggestionsApi.js";

function useToken(): string {
  const { session } = useAuth();
  return session?.access_token ?? "";
}

export function suggestionQueryKey(token: string, filter: SuggestionListFilter) {
  return ["suggestions", token, "list", filter] as const;
}

export function useSuggestionList(filter: SuggestionListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: suggestionQueryKey(token, filter),
    queryFn: () => listSuggestions(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

export function useSuggestionListPaged(filter: SuggestionListFilter) {
  const token = useToken();
  return useQuery({
    queryKey: ["suggestions", token, "list-paged", filter] as const,
    queryFn: () => listSuggestionsPaged(token, filter),
    enabled: token !== "",
    retry: false,
  });
}

function useInvalidateSuggestions() {
  const token = useToken();
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: ["suggestions", token] });
}

export function useRefreshSuggestions() {
  const token = useToken();
  const invalidate = useInvalidateSuggestions();
  return useMutation<Suggestion[], unknown>({
    mutationFn: () => refreshSuggestions(token),
    onSuccess: invalidate,
  });
}

export function useDismissSuggestion() {
  const token = useToken();
  const invalidate = useInvalidateSuggestions();
  return useMutation<Suggestion, unknown, string>({
    mutationFn: (id) => dismissSuggestion(token, id),
    onSuccess: invalidate,
  });
}

export function useCompleteSuggestion() {
  const token = useToken();
  const invalidate = useInvalidateSuggestions();
  return useMutation<Suggestion, unknown, string>({
    mutationFn: (id) => completeSuggestion(token, id),
    onSuccess: invalidate,
  });
}
