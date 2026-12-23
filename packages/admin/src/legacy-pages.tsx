// Temporary: connects the old page components in admin-app.tsx to the query client.
// Each page goes when its feature replaces it. When the last one is gone, delete this file together with admin-app.tsx,
// legacy.css and the line in styles.css that imports it.
import { ThemeProvider } from "@mui/material";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState, type ReactNode } from "react";
import {
  adminTheme,
  ConversationModal,
  KnowledgeBase,
  LeadCenter,
  SiteInstallPage,
  type KnowledgeInput,
} from "./admin-app.js";
import {
  createQaPair,
  deleteQaPair,
  getBusinessInfo,
  getSiteSettings,
  listConversationMessages,
  listLeads,
  listQaPairs,
  updateBusinessInfo,
  updateLeadStatus,
  updateQaPair,
  type BusinessInfo,
  type ConversationMessage,
  type Lead,
} from "./lib/api.js";
import { useToast } from "./lib/toast.js";

const PAGE_SIZE = 20;

export function LegacyLeadsPage() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const [page, setPage] = useState(1);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const leads = useQuery({
    queryKey: ["legacy-leads", page],
    queryFn: () => listLeads({ query: { page, limit: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  });
  const statusChange = useMutation({
    mutationFn: ({ id, status }: Pick<Lead, "id" | "status">) => updateLeadStatus({ path: { id }, body: { status } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["legacy-leads"] });
      showToast("Lead status updated");
    },
  });

  async function refresh(): Promise<void> {
    const result = await leads.refetch();
    if (result.isSuccess) showToast("Leads refreshed");
  }

  return (
    <LegacyTheme>
      <LeadCenter
        leads={leads.data?.items ?? []}
        pagination={leads.data?.pagination ?? { page, limit: PAGE_SIZE, total: 0 }}
        onRefresh={() => void refresh()}
        onPageChange={setPage}
        onOpenTranscript={setConversationId}
        onUpdateStatus={(id, status) => statusChange.mutate({ id, status })}
      />
      {conversationId ? (
        <LegacyConversation conversationId={conversationId} onClose={() => setConversationId(null)} />
      ) : null}
    </LegacyTheme>
  );
}

function LegacyConversation({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { data, error, isPending, dataUpdatedAt } = useQuery({
    queryKey: ["legacy-conversation", conversationId],
    queryFn: () => fetchAllMessages(conversationId),
    refetchInterval: 2_000,
    gcTime: 0,
    meta: { showsOwnError: true },
  });
  const transcript = {
    conversationId,
    messages: data ?? [],
    loading: isPending,
    error: error?.message,
    lastUpdatedAt: dataUpdatedAt ? new Date(dataUpdatedAt).toISOString() : undefined,
  };
  return <ConversationModal transcript={transcript} onClose={onClose} />;
}

async function fetchAllMessages(id: string): Promise<ConversationMessage[]> {
  const messages: ConversationMessage[] = [];
  for (let page = 1, total = 1; messages.length < total; page += 1) {
    const body = await listConversationMessages({ path: { id }, query: { page, limit: 100 } });
    if (body.items.length === 0) break;
    messages.push(...body.items);
    total = body.pagination.total;
  }
  return messages;
}

export function LegacyKnowledgePage() {
  const queryClient = useQueryClient();
  const showToast = useToast();
  const [page, setPage] = useState(1);
  // Never cached: the old form takes over whatever arrives, so a later refresh would overwrite what is being typed.
  const businessInfo = useQuery({
    queryKey: ["legacy-business-info"],
    queryFn: async () => (await getBusinessInfo()).businessInfo,
    staleTime: Infinity,
    gcTime: 0,
  });
  const qaPairs = useQuery({
    queryKey: ["legacy-qa-pairs", page],
    queryFn: () => listQaPairs({ query: { page, limit: PAGE_SIZE } }),
    placeholderData: keepPreviousData,
  });

  const { mutateAsync: putBusinessInfo } = useMutation({
    mutationFn: (body: BusinessInfo) => updateBusinessInfo({ body }),
    onSuccess: (_data, saved) => {
      queryClient.setQueryData(["legacy-business-info"], saved);
      showToast("Business info saved");
    },
  });
  const reloadQaPairs = () => queryClient.invalidateQueries({ queryKey: ["legacy-qa-pairs"] });
  const creation = useMutation({
    mutationFn: (body: KnowledgeInput) => createQaPair({ body }),
    onSuccess: async () => {
      setPage(1);
      await reloadQaPairs();
      showToast("Q&A added");
    },
  });
  const change = useMutation({
    mutationFn: ({ id, body }: { id: string; body: KnowledgeInput }) => updateQaPair({ path: { id }, body }),
    onSuccess: async () => {
      await reloadQaPairs();
      showToast("Q&A updated");
    },
  });
  const deletion = useMutation({
    mutationFn: (id: string) => deleteQaPair({ path: { id } }),
    onSuccess: async () => {
      await reloadQaPairs();
      showToast("Q&A deleted");
    },
  });
  // The old form starts its auto-save delay again whenever this function changes.
  const saveBusinessInfo = useCallback((next: BusinessInfo) => settle(putBusinessInfo(next)), [putBusinessInfo]);

  if (!businessInfo.data) return null;
  return (
    <LegacyTheme>
      <KnowledgeBase
        businessInfo={businessInfo.data}
        qaPairs={qaPairs.data?.items ?? []}
        pagination={qaPairs.data?.pagination ?? { page, limit: PAGE_SIZE, total: 0 }}
        onPageChange={setPage}
        onSaveBusinessInfo={saveBusinessInfo}
        onCreateKnowledge={(body) => settle(creation.mutateAsync(body))}
        onUpdateKnowledge={(id, body) => settle(change.mutateAsync({ id, body }))}
        onDeleteKnowledge={(id) => settle(deletion.mutateAsync(id))}
      />
    </LegacyTheme>
  );
}

export function LegacySitePage() {
  const site = useQuery({ queryKey: ["legacy-site"], queryFn: async () => (await getSiteSettings()).site });
  return (
    <LegacyTheme>
      <SiteInstallPage settings={site.data ?? { embedCode: "" }} />
    </LegacyTheme>
  );
}

function LegacyTheme({ children }: { children: ReactNode }) {
  return <ThemeProvider theme={adminTheme}>{children}</ThemeProvider>;
}

/** The old components expect a promise that never fails. The query client has already shown the error. */
async function settle(request: Promise<unknown>): Promise<void> {
  await request.catch(() => undefined);
}
