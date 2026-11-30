import { useQuery } from "@tanstack/react-query";
import { sydneyApi } from "./sydneyApi";

export type ChatProject = { project_id: string; title: string };

// Maps each linked chat to its project. Built from the project list and details,
// because the backend offers no chat -> project lookup.
export function useChatProjectMap() {
  return useQuery({
    queryKey: ["chat-project-map"],
    staleTime: 30_000,
    queryFn: async () => {
      const list = (await sydneyApi.listProjects(true)).projects ?? [];
      const details = await Promise.all(list.map((p) => sydneyApi.getProject(p.project_id).catch(() => null)));
      const map = new Map<string, ChatProject>();
      for (const d of details) {
        const dd = d as unknown as { project_id: string; title: string; chats?: { chat_id: string }[] } | null;
        if (!dd) continue;
        for (const c of dd.chats ?? []) map.set(c.chat_id, { project_id: dd.project_id, title: dd.title });
      }
      return map;
    },
  });
}
