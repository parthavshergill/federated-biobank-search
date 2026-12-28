import type { QueryRequest, SiteAnswer, SiteManifest, SiteStock, Stock, Trace } from "@fbs/contracts";

export interface ConnectedSite {
  siteId: string;
  manifest: SiteManifest;
  /** The site's last call of any kind. */
  lastSeenAt: Date;
}

/** One question for one site. */
export interface StoredTask {
  id: string;
  siteId: string;
  /** null until the site answers. */
  answer: SiteAnswer | null;
  /** How often the site has asked to try again. */
  retries: number;
  /** The latest time it was handed out. */
  claimedAt: Date | null;
  answeredAt: Date | null;
  /** Synthetic sites only. */
  trace: Trace | null;
  tracedAt: Date | null;
}

export interface StoredQuery {
  id: string;
  request: QueryRequest;
  createdAt: Date;
  /** When its tasks stop accepting answers. */
  expiresAt: Date;
  /** At most one per site. */
  tasks: StoredTask[];
}

/**
 * Everything the hub remembers: site manifests, questions and counts. Never
 * patient data. An implementation decides nothing; the rules are in hub.ts, and
 * the caller supplies the time.
 *
 * Several hubs may share one store, so claimTask, saveAnswer and releaseTask must be atomic.
 * test/store-contract.ts is the full definition: a new provider has to pass it.
 */
export interface DataStore {
  /** Also counts as seeing the site. */
  saveManifest(siteId: string, manifest: SiteManifest, now: Date): Promise<void>;
  /** Notes that a site called. Does nothing if it has no manifest yet. */
  seeSite(siteId: string, now: Date): Promise<void>;
  /** Every site that has ever connected, ordered by id. */
  listSites(): Promise<ConnectedSite[]>;
  /** Replaces what a connected site last published. null removes it. */
  saveStock(siteId: string, stock: Stock | null): Promise<void>;
  /** Of every site that has published its stock, ordered by id. */
  listStock(): Promise<SiteStock[]>;
  /** Saves the question and all its tasks, or nothing. */
  saveQuery(query: StoredQuery): Promise<void>;
  /** The question with its tasks ordered by site id. */
  getQuery(id: string): Promise<StoredQuery | undefined>;
  /**
   * Returns a site's open task that expires soonest, and holds it back from
   * everyone until `heldUntil`. Skips tasks that are being held back.
   */
  claimTask(siteId: string, now: Date, heldUntil: Date): Promise<ClaimedTask | undefined>;
  /** Counts a retry and holds the open task back until `heldUntil`. False in the same cases as saveAnswer. */
  releaseTask(siteId: string, taskId: string, now: Date, heldUntil: Date): Promise<boolean>;
  /** Saves the first answer to an open task. False if it isn't this site's, is answered, or has expired. */
  saveAnswer(siteId: string, taskId: string, answer: SiteAnswer, now: Date): Promise<boolean>;
  /** Saves the first trace of an answered task. False if it isn't this site's, is open, or has one. */
  saveTrace(siteId: string, taskId: string, trace: Trace, now: Date): Promise<boolean>;
}

export interface ClaimedTask {
  id: string;
  expiresAt: Date;
  request: QueryRequest;
}
