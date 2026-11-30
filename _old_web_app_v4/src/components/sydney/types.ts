/** Present only when the backend flag `sydney_doc_freshness_v1` is enabled. */
export type SydneyFreshness = {
  document_id?: string;
  version?: number | string | null;
  sha256?: string;
  status?: string;
  stale?: boolean;
};

export type SydneySource = {
  id: string;
  text?: string;
  score?: number;
  collection?: string;
  page?: number | null;
  section?: string | null;
  metadata?: Record<string, unknown>;
  freshness?: SydneyFreshness | null;
  pinned?: boolean;
  stale?: boolean;
};

export type SydneyConflict = {
  source_a: string;
  source_b: string;
  shared_terms?: string[];
  disagreement_signal?: boolean;
  severity?: "info" | "review";
};

export type SydneyCitationReport = {
  citations?: string[];
  unknown_ids?: string[];
  duplicates?: string[];
  malformed?: string[];
  valid?: boolean;
};

export type SydneyChatBlock = {
  citation_report?: SydneyCitationReport;
  conflicts?: SydneyConflict[];
  shadow_source_ids?: string[];
  sources?: SydneySource[];
};
