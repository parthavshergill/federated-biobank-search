import type { QueryRequest, SiteAnswer, SiteManifest } from "@fbs/contracts";

export interface ConnectedSite {
  siteId: string;
  manifest: SiteManifest;
}

/** One question for one site. */
export interface StoredTask {
  id: string;
  siteId: string;
  /** null until the site answers. */
  answer: SiteAnswer | null;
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
 * Several hubs may share one store, so claimTask and saveAnswer must be atomic.
 * test/store-contract.ts is the full definition: a new provider has to pass it.
 */
export interface DataStore {
  saveManifest(siteId: string, manifest: SiteManifest): Promise<void>;
  /** Every site that has ever connected, ordered by id. */
  listSites(): Promise<ConnectedSite[]>;
  /** Saves the question and all its tasks, or nothing. */
  saveQuery(query: StoredQuery): Promise<void>;
  /** The question with its tasks ordered by site id. */
  getQuery(id: string): Promise<StoredQuery | undefined>;
  /**
   * Marks a site's open task that expires soonest as claimed at `now`, and
   * returns it. Skips tasks that were claimed after `staleBefore`.
   */
  claimTask(siteId: string, now: Date, staleBefore: Date): Promise<ClaimedTask | undefined>;
  /** Saves the first answer to an open task. False if it isn't this site's, is answered, or has expired. */
  saveAnswer(siteId: string, taskId: string, answer: SiteAnswer, now: Date): Promise<boolean>;
}

export interface ClaimedTask {
  id: string;
  expiresAt: Date;
  request: QueryRequest;
}
