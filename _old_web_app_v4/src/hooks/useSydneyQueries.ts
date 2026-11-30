import {
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  sydneyApi,
  type ExportFormat,
  type SummaryStyle,
} from "../lib/sydneyApi";

export const sydneyKeys = {
  all: ["sydney"] as const,
  health: () => [...sydneyKeys.all, "health"] as const,
  metrics: () => [...sydneyKeys.all, "metrics"] as const,
  projects: () => [...sydneyKeys.all, "projects"] as const,
  project: (projectId: string) =>
    [...sydneyKeys.all, "project", projectId] as const,
  chats: (projectId: string) =>
    [...sydneyKeys.all, "chats", projectId] as const,
  documents: (projectId: string) =>
    [...sydneyKeys.all, "documents", projectId] as const,
};

export function useSydneyHealth() {
  return useQuery({
    queryKey: sydneyKeys.health(),
    queryFn: () => sydneyApi.health(),
    retry: 1,
  });
}

export function useSydneyMetrics() {
  return useQuery({
    queryKey: sydneyKeys.metrics(),
    queryFn: () => sydneyApi.metrics(),
    retry: 1,
  });
}

export function useProjects() {
  return useQuery({
    queryKey: sydneyKeys.projects(),
    queryFn: async () => {
      const result = await sydneyApi.listProjects();
      return result.projects ?? [];
    },
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { title: string; description?: string }) =>
      sydneyApi.createProject(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: sydneyKeys.projects() });
    },
  });
}

export function useDeleteProject() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (projectId: string) => sydneyApi.deleteProject(projectId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: sydneyKeys.projects() });
    },
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: sydneyKeys.project(projectId),
    queryFn: () => sydneyApi.getProject(projectId),
    enabled: Boolean(projectId),
  });
}

export function useProjectChats(projectId: string) {
  return useQuery({
    queryKey: sydneyKeys.chats(projectId),
    queryFn: async () => {
      const result = await sydneyApi.listProjectChats(projectId);
      return result.chats ?? [];
    },
    enabled: Boolean(projectId),
  });
}

export function useAddProjectChat(projectId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (chatId: string) =>
      sydneyApi.addProjectChat(projectId, chatId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: sydneyKeys.chats(projectId),
      });
    },
  });
}

export function useProjectDocuments(projectId: string) {
  return useQuery({
    queryKey: sydneyKeys.documents(projectId),
    queryFn: async () => {
      const result = await sydneyApi.listDocuments(projectId);
      return result.documents ?? [];
    },
    enabled: Boolean(projectId),
  });
}

export function useUploadDocument(projectId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      file: File;
      title: string;
      onProgress?: (percent: number) => void;
    }) =>
      sydneyApi.uploadDocument(
        projectId,
        input.file,
        input.title,
        input.onProgress,
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: sydneyKeys.documents(projectId),
      });
    },
  });
}

export function useIndexDocument(projectId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (documentId: string) =>
      sydneyApi.indexDocument(projectId, documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: sydneyKeys.documents(projectId),
      });
    },
  });
}

export function useSummarizeDocument() {
  return useMutation({
    mutationFn: (input: {
      documentId: string;
      style: SummaryStyle;
      maxWords: number;
    }) =>
      sydneyApi.summarizeDocument(input.documentId, {
        style: input.style,
        max_words: input.maxWords,
      }),
  });
}

export function useTreatyAnalysis() {
  return useMutation({
    mutationFn: (documentId: string) =>
      sydneyApi.treatyAnalysis(documentId),
  });
}

export function useAskProject(projectId: string) {
  return useMutation({
    mutationFn: (input: {
      question: string;
      documentIds?: string[];
      conversationContext?: string;
    }) =>
      sydneyApi.askProject(projectId, {
        question: input.question,
        document_ids: input.documentIds,
        conversation_context: input.conversationContext,
      }),
  });
}

export function useExportChat() {
  return useMutation({
    mutationFn: (input: { chatId: string; format: ExportFormat }) =>
      sydneyApi.exportChat(input.chatId, input.format),
  });
}
