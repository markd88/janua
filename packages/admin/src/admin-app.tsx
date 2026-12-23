// Temporary: the old pages, which legacy-pages.tsx connects to the server. Features replace them one by one.
import { Fragment, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import {
  Box,
  Button,
  FormControl,
  MenuItem,
  Paper,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  Toolbar,
  Tooltip,
  Typography,
  createTheme,
} from "@mui/material";
import type { BusinessInfo, ConversationMessage, LeadRecord, QaPair } from "@janua/api/admin-contract";
import { Link } from "react-router-dom";

type BusinessInfoDraft = Omit<BusinessInfo, "customFields"> & {
  customFields: Array<{ key: string; value: string }>;
};

export type KnowledgeInput = Pick<QaPair, "question" | "answer" | "tags">;

type SiteSettings = {
  embedCode: string;
};

type PaginationState = {
  page: number;
  limit: number;
  total: number;
};

type SortOrder = "asc" | "desc";

type LeadColumnId = "name" | "phone" | "email" | "createdAt" | "status";

type LeadColumn = {
  id: LeadColumnId;
  label: string;
  numeric?: boolean;
};

type FaqColumnId = "question" | "answer";

type FaqColumn = {
  id: FaqColumnId;
  label: string;
};

const leadColumns: LeadColumn[] = [
  { id: "name", label: "Name" },
  { id: "phone", label: "Phone" },
  { id: "email", label: "Email" },
  { id: "createdAt", label: "Created" },
  { id: "status", label: "Status" },
];

const faqColumns: FaqColumn[] = [
  { id: "question", label: "Question" },
  { id: "answer", label: "Answer" },
];

export const adminTheme = createTheme({
  palette: {
    mode: "light",
    background: {
      default: "#f5f5f7",
      paper: "rgba(255, 255, 255, 0.86)",
    },
    primary: {
      main: "#007aff",
      dark: "#0066cc",
    },
    text: {
      primary: "#1d1d1f",
      secondary: "#6e6e73",
    },
    divider: "rgba(29, 29, 31, 0.1)",
  },
  typography: {
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  shape: {
    borderRadius: 14,
  },
  components: {
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 999,
          textTransform: "none",
          fontWeight: 700,
        },
      },
    },
  },
});

export function LeadCenter({
  leads: loadedLeads,
  pagination,
  onRefresh,
  onPageChange,
  onOpenTranscript,
  onUpdateStatus,
}: {
  /** Undefined until they are loaded. */
  leads: LeadRecord[] | undefined;
  pagination: PaginationState;
  onRefresh: () => void;
  onPageChange: (page: number) => void;
  onOpenTranscript: (conversationId: string) => void;
  onUpdateStatus: (id: string, status: LeadRecord["status"]) => void;
}) {
  const [order, setOrder] = useState<SortOrder>("desc");
  const [orderBy, setOrderBy] = useState<LeadColumnId>("createdAt");
  const sortedLeads = useMemo(() => sortLeads(loadedLeads ?? [], order, orderBy), [loadedLeads, order, orderBy]);

  function handleSort(columnId: LeadColumnId): void {
    const isAsc = orderBy === columnId && order === "asc";
    setOrder(isAsc ? "desc" : "asc");
    setOrderBy(columnId);
  }

  return (
    <section className="page" data-page="leads">
      <div className="page-actions">
        <Button variant="contained" type="button" onClick={onRefresh}>
          Refresh Leads
        </Button>
      </div>
      {sortedLeads.length > 0 ? (
        <Paper elevation={0} sx={{ overflow: "hidden", border: "1px solid", borderColor: "divider" }}>
          <Toolbar
            sx={{
              minHeight: 64,
              bgcolor: "background.paper",
              display: "flex",
              justifyContent: "space-between",
              gap: 2,
            }}
          >
            <Typography variant="h6" component="div">
              Lead Center
            </Typography>
            <Typography color="text.secondary" variant="body2">
              {pagination.total} total leads
            </Typography>
          </Toolbar>
          <TableContainer>
            <Table sx={{ minWidth: 860 }} aria-label="lead center table">
              <TableHead>
                <TableRow>
                  {leadColumns.map((column) => (
                    <TableCell
                      key={column.id}
                      align={column.numeric ? "right" : "left"}
                      sortDirection={orderBy === column.id ? order : false}
                    >
                      <TableSortLabel
                        active={orderBy === column.id}
                        direction={orderBy === column.id ? order : "asc"}
                        onClick={() => handleSort(column.id)}
                      >
                        {column.label}
                      </TableSortLabel>
                    </TableCell>
                  ))}
                  <TableCell align="right">Conversation</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedLeads.map((lead) => (
                  <TableRow hover key={lead.id}>
                    <TableCell component="th" id={`lead-${lead.id}`} scope="row">
                      {lead.name}
                      {lead.company ? (
                        <Typography variant="body2" color="text.secondary">
                          {lead.company}
                        </Typography>
                      ) : null}
                    </TableCell>
                    <TableCell>{lead.phone || "-"}</TableCell>
                    <TableCell>{lead.email || "-"}</TableCell>
                    <TableCell>{formatDate(lead.createdAt)}</TableCell>
                    <TableCell>
                      <FormControl size="small" fullWidth>
                        <Select
                          value={lead.status}
                          onChange={(event) => onUpdateStatus(lead.id, event.target.value as LeadRecord["status"])}
                        >
                          <MenuItem value="new">New</MenuItem>
                          <MenuItem value="contacted">Contacted</MenuItem>
                          <MenuItem value="not_interested">Not interested</MenuItem>
                        </Select>
                      </FormControl>
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        variant="outlined"
                        size="small"
                        type="button"
                        disabled={!lead.conversationId}
                        onClick={() => lead.conversationId && onOpenTranscript(lead.conversationId)}
                      >
                        Show conversation
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={pagination.total}
            page={Math.max(0, pagination.page - 1)}
            rowsPerPage={pagination.limit}
            rowsPerPageOptions={[pagination.limit]}
            onPageChange={(_, page) => onPageChange(page + 1)}
          />
        </Paper>
      ) : loadedLeads ? (
        <EmptyState
          title="Your lead inbox is empty"
          detail="Install the widget on your site, then test with a message like 'Can someone call me?' to make sure capture works."
          actionLabel="Install the widget"
          to="/site"
        />
      ) : null}
    </section>
  );
}

function EmptyState({
  title,
  detail,
  actionLabel,
  to,
}: {
  title: string;
  detail: string;
  actionLabel?: string;
  to?: string;
}) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
      {actionLabel && to ? (
        <Link className="button-link" to={to}>
          {actionLabel}
        </Link>
      ) : null}
    </div>
  );
}

export function KnowledgeBase({
  businessInfo,
  qaPairs,
  pagination,
  onPageChange,
  onSaveBusinessInfo,
  onCreateKnowledge,
  onUpdateKnowledge,
  onDeleteKnowledge,
}: {
  businessInfo: BusinessInfo;
  qaPairs: QaPair[];
  pagination: PaginationState;
  onPageChange: (page: number) => void;
  onSaveBusinessInfo: (input: BusinessInfo) => Promise<void>;
  onCreateKnowledge: (input: KnowledgeInput) => Promise<void>;
  onUpdateKnowledge: (id: string, input: KnowledgeInput) => Promise<void>;
  onDeleteKnowledge: (id: string) => Promise<void>;
}) {
  return (
    <section className="page" data-page="knowledge">
      <div className="split">
        <BusinessInfoForm businessInfo={businessInfo} onSave={onSaveBusinessInfo} />
        <KnowledgeList
          qaPairs={qaPairs}
          pagination={pagination}
          onPageChange={onPageChange}
          onCreate={onCreateKnowledge}
          onUpdate={onUpdateKnowledge}
          onDelete={onDeleteKnowledge}
        />
      </div>
    </section>
  );
}

function BusinessInfoForm({
  businessInfo,
  onSave,
}: {
  businessInfo: BusinessInfo;
  onSave: (input: BusinessInfo) => Promise<void>;
}) {
  const [draft, setDraft] = useState<BusinessInfoDraft>(() => businessInfoToDraft(businessInfo));

  useEffect(() => {
    setDraft(businessInfoToDraft(businessInfo));
  }, [businessInfo]);

  function update(name: keyof typeof draft, value: string): void {
    setDraft((current) => ({ ...current, [name]: value }));
  }

  useEffect(() => {
    const payload = draftToBusinessInfo(draft);
    if (JSON.stringify(payload) === JSON.stringify(businessInfo)) return;
    return scheduleDebouncedSave(() => onSave(payload));
  }, [draft, businessInfo, onSave]);

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void onSave(draftToBusinessInfo(draft));
  }

  return (
    <section className="card">
      <h4>Business basics</h4>
      <form className="stack" onSubmit={submit}>
        <TextField
          label="Business name"
          value={draft.businessName}
          onChange={(value) => update("businessName", value)}
        />
        <TextField label="Phone" value={draft.phone} onChange={(value) => update("phone", value)} />
        <TextField label="Email" value={draft.email} onChange={(value) => update("email", value)} />
        <TextField label="Address" value={draft.address} onChange={(value) => update("address", value)} />
        <TextField label="Store hours" value={draft.storeHours} onChange={(value) => update("storeHours", value)} />
        <TextAreaField
          label="Business description"
          value={draft.services}
          onChange={(value) => update("services", value)}
          placeholder="Describe what your business does, who you serve, and what customers can ask about."
          helper="Tell the AI about your website and business so it can answer customers accurately."
        />
        <button type="submit">Save Business Info</button>
        <small className="muted">Auto-saves after edits.</small>
      </form>
    </section>
  );
}

function KnowledgeList({
  qaPairs,
  pagination,
  onPageChange,
  onCreate,
  onUpdate,
  onDelete,
}: {
  qaPairs: QaPair[];
  pagination: PaginationState;
  onPageChange: (page: number) => void;
  onCreate: (input: KnowledgeInput) => Promise<void>;
  onUpdate: (id: string, input: KnowledgeInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const [newItem, setNewItem] = useState({ question: "", answer: "" });
  const [isCreateOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ question: "", answer: "" });
  const [order, setOrder] = useState<SortOrder>("asc");
  const [orderBy, setOrderBy] = useState<FaqColumnId>("question");
  const sortedPairs = useMemo(() => sortFaqPairs(qaPairs, order, orderBy), [qaPairs, order, orderBy]);

  function handleSort(columnId: FaqColumnId): void {
    const isAsc = orderBy === columnId && order === "asc";
    setOrder(isAsc ? "desc" : "asc");
    setOrderBy(columnId);
  }

  function submitNew(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void onCreate({
      question: newItem.question,
      answer: newItem.answer,
      tags: [],
    }).then(() => {
      setNewItem({ question: "", answer: "" });
      setCreateOpen(false);
    });
  }

  function startEdit(pair: QaPair): void {
    setEditingId(pair.id);
    setEditDraft({ question: pair.question, answer: pair.answer });
  }

  function submitEdit(id: string, event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void onUpdate(id, {
      question: editDraft.question,
      answer: editDraft.answer,
      tags: qaPairs.find((pair) => pair.id === id)?.tags ?? [],
    }).then(() => setEditingId(null));
  }

  return (
    <section className="card">
      <div className="card-heading">
        <h4>FAQ</h4>
        <Button variant="contained" type="button" onClick={() => setCreateOpen(true)}>
          Add FAQ
        </Button>
      </div>
      {qaPairs.length > 0 ? (
        <Paper elevation={0} sx={{ overflow: "hidden", border: "1px solid", borderColor: "divider" }}>
          <TableContainer>
            <Table sx={{ minWidth: 760 }} aria-label="FAQ table">
              <TableHead>
                <TableRow>
                  {faqColumns.map((column) => (
                    <TableCell key={column.id} sortDirection={orderBy === column.id ? order : false}>
                      <TableSortLabel
                        active={orderBy === column.id}
                        direction={orderBy === column.id ? order : "asc"}
                        onClick={() => handleSort(column.id)}
                      >
                        {column.label}
                      </TableSortLabel>
                    </TableCell>
                  ))}
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {sortedPairs.map((pair) => (
                  <TableRow hover key={pair.id}>
                    {editingId === pair.id ? (
                      <>
                        <TableCell colSpan={2}>
                          <form className="stack" onSubmit={(event) => submitEdit(pair.id, event)}>
                            <input
                              value={editDraft.question}
                              onChange={(event) =>
                                setEditDraft((draft) => ({ ...draft, question: event.currentTarget.value }))
                              }
                              required
                            />
                            <textarea
                              value={editDraft.answer}
                              onChange={(event) =>
                                setEditDraft((draft) => ({ ...draft, answer: event.currentTarget.value }))
                              }
                              required
                            />
                            <div className="actions">
                              <Button variant="contained" type="submit">
                                Save
                              </Button>
                              <Button variant="outlined" type="button" onClick={() => setEditingId(null)}>
                                Cancel
                              </Button>
                            </div>
                          </form>
                        </TableCell>
                        <TableCell />
                      </>
                    ) : (
                      <>
                        <TableCell component="th" id={`faq-${pair.id}`} scope="row">
                          {pair.question}
                        </TableCell>
                        <TableCell>
                          <Typography
                            color="text.secondary"
                            sx={{ maxWidth: 520, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
                          >
                            {pair.answer}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">
                          <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1 }}>
                            <Button variant="outlined" size="small" type="button" onClick={() => startEdit(pair)}>
                              Edit
                            </Button>
                            <Button
                              color="error"
                              variant="outlined"
                              size="small"
                              type="button"
                              onClick={() => void onDelete(pair.id)}
                            >
                              Delete
                            </Button>
                          </Box>
                        </TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination
            component="div"
            count={pagination.total}
            page={Math.max(0, pagination.page - 1)}
            rowsPerPage={pagination.limit}
            rowsPerPageOptions={[pagination.limit]}
            onPageChange={(_, page) => onPageChange(page + 1)}
          />
        </Paper>
      ) : (
        <EmptyState
          title="Add your first customer question"
          detail="Good starters: pricing, opening hours, appointment booking, refunds, and emergencies."
        />
      )}
      {isCreateOpen ? (
        <FaqModal
          draft={newItem}
          title="Add FAQ"
          submitLabel="Add FAQ"
          onChange={setNewItem}
          onClose={() => setCreateOpen(false)}
          onSubmit={submitNew}
        />
      ) : null}
    </section>
  );
}

function FaqModal({
  draft,
  title,
  submitLabel,
  onChange,
  onClose,
  onSubmit,
}: {
  draft: { question: string; answer: string };
  title: string;
  submitLabel: string;
  onChange: (draft: { question: string; answer: string }) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <div className="modal">
      <div className="modal__backdrop" onClick={onClose}></div>
      <section className="modal__panel" role="dialog" aria-modal="true" aria-labelledby="faq-modal-title">
        <div className="modal__header">
          <h3 id="faq-modal-title">{title}</h3>
          <button className="button-secondary" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <form className="stack" onSubmit={onSubmit}>
          <label>
            Question
            <input
              autoFocus
              value={draft.question}
              onChange={(event) => onChange({ ...draft, question: event.currentTarget.value })}
              placeholder="Do you offer same-day appointments?"
              required
            />
          </label>
          <label>
            Answer
            <textarea
              value={draft.answer}
              onChange={(event) => onChange({ ...draft, answer: event.currentTarget.value })}
              placeholder="Yes. We offer same-day appointments when a technician is available."
              required
            />
          </label>
          <div className="actions">
            <button type="submit">{submitLabel}</button>
            <button className="button-secondary" type="button" onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function SiteInstallPage({ settings }: { settings: SiteSettings }) {
  const hasEmbedCode = settings.embedCode.trim().length > 0;

  async function copyEmbedCode(): Promise<void> {
    if (!hasEmbedCode) return;
    await navigator.clipboard.writeText(settings.embedCode);
  }

  return (
    <section className="page" data-page="site">
      <div className="split">
        <section className="card">
          <h4>Install widget</h4>
          <ol className="install-steps">
            <li>Copy the install code.</li>
            <li>Paste it onto your website before the closing body tag.</li>
            <li>Publish your website changes.</li>
            <li>Open your website and test the chat widget.</li>
          </ol>
          <pre>
            {hasEmbedCode ? (
              <HighlightedHtmlCode code={settings.embedCode} />
            ) : (
              <code>Loading widget install code...</code>
            )}
          </pre>
          <button type="button" onClick={() => void copyEmbedCode()} disabled={!hasEmbedCode}>
            Copy install code
          </button>
        </section>
      </div>
      <section className="card">
        <h4>Customize widget</h4>
        <p className="muted">Widget appearance customization is coming soon.</p>
      </section>
    </section>
  );
}

function HighlightedHtmlCode({ code }: { code: string }) {
  const lines = code.split("\n");

  return (
    <code className="html-code">
      {lines.map((line, index) => (
        <Fragment key={`${line}-${index}`}>
          {highlightHtmlLine(line)}
          {index < lines.length - 1 ? "\n" : null}
        </Fragment>
      ))}
    </code>
  );
}

function highlightHtmlLine(line: string): ReactNode {
  if (line === "<script") {
    return (
      <>
        <span className="html-code__punctuation">&lt;</span>
        <span className="html-code__tag">script</span>
      </>
    );
  }

  if (line === "></script>") {
    return (
      <>
        <span className="html-code__punctuation">&gt;&lt;/</span>
        <span className="html-code__tag">script</span>
        <span className="html-code__punctuation">&gt;</span>
      </>
    );
  }

  const attributeMatch = line.match(/^(\s*)([a-z-]+)(?:="([^"]*)")?$/);
  if (!attributeMatch) return line;

  const [, indent, name, value] = attributeMatch;
  return (
    <>
      {indent}
      <span className="html-code__attr">{name}</span>
      {value !== undefined ? (
        <>
          <span className="html-code__punctuation">=</span>
          <span className="html-code__string">"{value}"</span>
        </>
      ) : null}
    </>
  );
}

export function ConversationModal({
  transcript,
  onClose,
}: {
  transcript: {
    conversationId: string;
    messages: ConversationMessage[];
    loading: boolean;
    error?: string;
    lastUpdatedAt?: string;
  };
  onClose: () => void;
}) {
  return (
    <div id="conversation-modal" className="modal">
      <div className="modal__backdrop" onClick={onClose}></div>
      <section className="modal__panel" role="dialog" aria-modal="true" aria-labelledby="conversation-modal-title">
        <div className="modal__header">
          <div>
            <p className="eyebrow">Conversation</p>
            <h3 id="conversation-modal-title">Conversation {transcript.conversationId}</h3>
            <small>
              Live, refreshes every 2s
              {transcript.lastUpdatedAt ? ` · Updated ${formatDate(transcript.lastUpdatedAt)}` : ""}
            </small>
          </div>
          <button className="button-secondary" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        <div id="conversation-modal-body" className="transcript">
          {transcript.loading ? <p>Loading transcript...</p> : null}
          {transcript.error ? <p>{transcript.error}</p> : null}
          {!transcript.loading && !transcript.error && transcript.messages.length === 0 ? (
            <p>No conversation messages yet.</p>
          ) : null}
          {transcript.messages.map((message, index) => (
            <div
              className={`transcript__message transcript__message--${message.role}`}
              key={`${message.createdAt}-${index}`}
            >
              <strong>{message.role}</strong>
              <p>{message.content}</p>
              <small>{formatDate(message.createdAt)}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function TextField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label>
      {label}
      <input value={value} onChange={(event) => onChange(event.currentTarget.value)} />
    </label>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  placeholder,
  helper,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  helper?: string;
}) {
  return (
    <label>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        {label}
        {helper ? (
          <Tooltip title={helper} arrow>
            <span
              aria-label={`${label} help`}
              style={{
                alignItems: "center",
                border: "1px solid rgba(29, 29, 31, 0.18)",
                borderRadius: 999,
                color: "#6e6e73",
                cursor: "help",
                display: "inline-flex",
                fontSize: 12,
                fontWeight: 800,
                height: 18,
                justifyContent: "center",
                width: 18,
              }}
            >
              ?
            </span>
          </Tooltip>
        ) : null}
      </span>
      <textarea
        value={value}
        placeholder={placeholder}
        rows={5}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}

function sortLeads(leads: LeadRecord[], order: SortOrder, orderBy: LeadColumnId): LeadRecord[] {
  return [...leads].sort((a, b) => {
    const comparison = compareLeadValues(getLeadSortValue(a, orderBy), getLeadSortValue(b, orderBy));
    return order === "asc" ? comparison : -comparison;
  });
}

function getLeadSortValue(lead: LeadRecord, columnId: LeadColumnId): string | number {
  if (columnId === "createdAt") return Date.parse(lead.createdAt) || 0;
  return String(lead[columnId] ?? "").toLowerCase();
}

function sortFaqPairs(qaPairs: QaPair[], order: SortOrder, orderBy: FaqColumnId): QaPair[] {
  return [...qaPairs].sort((a, b) => {
    const comparison = compareLeadValues(getFaqSortValue(a, orderBy), getFaqSortValue(b, orderBy));
    return order === "asc" ? comparison : -comparison;
  });
}

function getFaqSortValue(pair: QaPair, columnId: FaqColumnId): string | number {
  return pair[columnId].toLowerCase();
}

function compareLeadValues(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function scheduleDebouncedSave(save: () => Promise<void>): () => void {
  const timeout = window.setTimeout(() => {
    void save();
  }, 800);
  return () => window.clearTimeout(timeout);
}

function businessInfoToDraft(info: BusinessInfo): BusinessInfoDraft {
  return {
    ...info,
    customFields: Object.entries(info.customFields).map(([key, value]) => ({ key, value })),
  };
}

function draftToBusinessInfo(draft: BusinessInfoDraft): BusinessInfo {
  return {
    businessName: draft.businessName,
    phone: draft.phone,
    email: draft.email,
    address: draft.address,
    storeHours: draft.storeHours,
    services: draft.services,
    customFields: Object.fromEntries(
      draft.customFields
        .map((field) => [field.key.trim(), field.value.trim()] as const)
        .filter(([key]) => Boolean(key)),
    ),
  };
}
