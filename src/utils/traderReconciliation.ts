export const KHALED_MAHROUS_SELLER_ID = 'A23IW2QPEITPWT';
export const KHALED_MAHROUS_NAME = 'خالد محروس';
export const FAKE_KHALED_MOHAMED_NAME = 'خالد محمد';

const attemptedDbRenameIds = new Set<string>();
const attemptedDbDeleteIds = new Set<string>();

export function resetTraderReconciliationSessionCache(): void {
  attemptedDbRenameIds.clear();
  attemptedDbDeleteIds.clear();
}

function normalizeArabicText(value: unknown): string {
  return String(value || '')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isKhaledMohamedName(name: unknown): boolean {
  const norm = normalizeArabicText(name);
  if (!norm) return false;
  return norm.includes(FAKE_KHALED_MOHAMED_NAME);
}

export function isKhaledMahrousName(name: unknown): boolean {
  const norm = normalizeArabicText(name);
  if (!norm) return false;
  return norm.includes(KHALED_MAHROUS_NAME);
}

export function extractTraderSellerId(trader: any): string {
  if (!trader || typeof trader !== 'object') return '';
  return String(
    trader.seller_id ||
      trader.seller_ids?.amazon ||
      (String(trader.id || '').trim() === KHALED_MAHROUS_SELLER_ID ? KHALED_MAHROUS_SELLER_ID : '')
  ).trim();
}

export function isKhaledMahrousTrader(trader: any): boolean {
  if (!trader || typeof trader !== 'object') return false;
  return (
    extractTraderSellerId(trader) === KHALED_MAHROUS_SELLER_ID ||
    String(trader.id || '').trim() === KHALED_MAHROUS_SELLER_ID
  );
}

async function deleteFakeTraderAndLinkedProductsInDb(traderId: string, dbClient: any): Promise<void> {
  if (!traderId || !dbClient || typeof dbClient.from !== 'function') return;
  if (attemptedDbDeleteIds.has(traderId)) return;
  attemptedDbDeleteIds.add(traderId);

  try {
    const invSyncTable = dbClient.from('inventory_sync');
    if (invSyncTable && typeof invSyncTable.delete === 'function') {
      const delInv = invSyncTable.delete();
      if (delInv && typeof delInv.eq === 'function') {
        await delInv.eq('trader_id', traderId);
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const invoicesTable = dbClient.from('invoices');
    if (invoicesTable && typeof invoicesTable.delete === 'function') {
      const delInvoices = invoicesTable.delete();
      if (delInvoices && typeof delInvoices.eq === 'function') {
        await delInvoices.eq('trader_id', traderId);
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const productsTable = dbClient.from('products');
    if (productsTable && typeof productsTable.delete === 'function') {
      const delProds = productsTable.delete();
      if (delProds && typeof delProds.eq === 'function') {
        await delProds.eq('trader_id', traderId);
      }
    }
  } catch {
    // non-fatal
  }

  try {
    const tradersTable = dbClient.from('traders');
    if (tradersTable && typeof tradersTable.delete === 'function') {
      const delTrd = tradersTable.delete();
      if (delTrd && typeof delTrd.eq === 'function') {
        await delTrd.eq('id', traderId);
      }
    }
  } catch {
    // non-fatal
  }
}

async function renameTraderToKhaledMahrousInDb(traderId: string, dbClient: any): Promise<void> {
  if (!traderId || !dbClient || typeof dbClient.from !== 'function') return;
  if (attemptedDbRenameIds.has(traderId)) return;
  attemptedDbRenameIds.add(traderId);

  try {
    const tradersTable = dbClient.from('traders');
    if (tradersTable && typeof tradersTable.update === 'function') {
      const upd = tradersTable.update({ seller_name: KHALED_MAHROUS_NAME });
      if (upd && typeof upd.eq === 'function') {
        await upd.eq('id', traderId);
      }
    }
  } catch {
    // non-fatal
  }
}

async function renameWrongImposterTraderInDb(
  traderId: string,
  replacementName: string,
  dbClient: any
): Promise<void> {
  if (!traderId || !dbClient || typeof dbClient.from !== 'function') return;
  const guardKey = `imposter:${traderId}`;
  if (attemptedDbRenameIds.has(guardKey)) return;
  attemptedDbRenameIds.add(guardKey);

  try {
    const tradersTable = dbClient.from('traders');
    if (tradersTable && typeof tradersTable.update === 'function') {
      const upd = tradersTable.update({ seller_name: replacementName });
      if (upd && typeof upd.eq === 'function') {
        await upd.eq('id', traderId);
      }
    }
  } catch {
    // non-fatal
  }
}

function purgeDeletedTraderFromLocalStorageById(traderId: string): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined' || !traderId) return;
  try {
    localStorage.removeItem(`radar_multi_tenant_products_${traderId}`);

    const invRaw = localStorage.getItem('radar_inventory_sync');
    if (invRaw) {
      const parsed = JSON.parse(invRaw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter((item: any) => String(item?.trader_id || '') !== String(traderId));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem('radar_inventory_sync', JSON.stringify(cleaned));
        }
      }
    }

    const invoicesRaw = localStorage.getItem('radar_invoices');
    if (invoicesRaw) {
      const parsed = JSON.parse(invoicesRaw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter((item: any) => String(item?.trader_id || '') !== String(traderId));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem('radar_invoices', JSON.stringify(cleaned));
        }
      }
    }

    const recordsRaw = localStorage.getItem('merchant_radar_inventory_records_v1');
    if (recordsRaw) {
      const parsed = JSON.parse(recordsRaw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter((item: any) => String(item?.traderId || '') !== String(traderId));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem('merchant_radar_inventory_records_v1', JSON.stringify(cleaned));
        }
      }
    }
  } catch {
    // non-fatal
  }
}

function scoreCanonicalKhaledMahrousCandidate(trader: any): number {
  let score = 0;
  const rawName = normalizeArabicText(trader?.seller_name || trader?.name);
  if (rawName === KHALED_MAHROUS_NAME) score += 100;
  else if (isKhaledMahrousName(rawName)) score += 60;
  else if (isKhaledMohamedName(rawName)) score += 10;

  if (trader?.amazon_refresh_token || trader?.refresh_token || trader?.api_keys?.amazon?.refreshToken) {
    score += 40;
  }
  if (trader?.email || trader?.gmail) score += 10;
  if (trader?.is_connected) score += 5;
  return score;
}

/**
 * Reconciles the traders list so:
 * 1. The trader with seller_id === 'A23IW2QPEITPWT' is strictly named 'خالد محروس'
 *    (updated in Supabase DB if it was 'خالد محمد'), deduplicated if extra dummy rows exist.
 * 2. Any fake trader named 'خالد محمد' (different seller_id or duplicate dummy) is deleted
 *    along with all its linked rows in `products` (both DB and localStorage).
 * 3. No other trader can appear with the name 'خالد محروس' or 'خالد محمد'.
 */
export function reconcileKhaledMahrousTraderRecords<T extends Record<string, any>>(
  rows: T[],
  dbClient?: any
): T[] {
  if (!Array.isArray(rows)) return [];

  const a23Indices: number[] = [];
  rows.forEach((row, idx) => {
    if (isKhaledMahrousTrader(row)) {
      a23Indices.push(idx);
    }
  });

  // Pick single canonical record for A23IW2QPEITPWT
  let canonicalA23Index = -1;
  if (a23Indices.length > 0) {
    canonicalA23Index = a23Indices[0];
    let bestScore = scoreCanonicalKhaledMahrousCandidate(rows[canonicalA23Index]);
    for (let i = 1; i < a23Indices.length; i++) {
      const idx = a23Indices[i];
      const sc = scoreCanonicalKhaledMahrousCandidate(rows[idx]);
      if (sc > bestScore) {
        bestScore = sc;
        canonicalA23Index = idx;
      }
    }
  }

  const fakeIdsToDelete: string[] = [];
  const result: T[] = [];

  rows.forEach((row, idx) => {
    if (!row || typeof row !== 'object') return;
    const rawName = row.seller_name ?? row.name ?? '';
    const hasSellerIdColumn =
      'seller_id' in row || 'seller_ids' in row || String(row.id || '').trim() === KHALED_MAHROUS_SELLER_ID;

    if (idx === canonicalA23Index) {
      const currentName = normalizeArabicText(rawName);
      if (currentName !== KHALED_MAHROUS_NAME && row.id) {
        void renameTraderToKhaledMahrousInDb(String(row.id), dbClient);
      }
      result.push({
        ...row,
        seller_name: KHALED_MAHROUS_NAME,
        ...('name' in row ? { name: KHALED_MAHROUS_NAME } : {}),
      });
      return;
    }

    // Duplicate extra A23IW2QPEITPWT row -> delete fake duplicate + its linked products
    if (isKhaledMahrousTrader(row)) {
      if (row.id) {
        fakeIdsToDelete.push(String(row.id));
        purgeDeletedTraderFromLocalStorageById(String(row.id));
        void deleteFakeTraderAndLinkedProductsInDb(String(row.id), dbClient);
      }
      return;
    }

    // Non-A23IW2QPEITPWT row with fake name 'خالد محمد' -> delete from traders + products
    if (isKhaledMohamedName(rawName)) {
      if (hasSellerIdColumn && row.id) {
        fakeIdsToDelete.push(String(row.id));
        purgeDeletedTraderFromLocalStorageById(String(row.id));
        void deleteFakeTraderAndLinkedProductsInDb(String(row.id), dbClient);
      }
      return;
    }

    // Prevent any OTHER trader (seller_id !== A23IW2QPEITPWT) from appearing with the name 'خالد محروس'
    if (isKhaledMahrousName(rawName)) {
      if (hasSellerIdColumn) {
        const sId = extractTraderSellerId(row);
        const safeFallbackName = sId ? `تاجر (${sId})` : `تاجر (${row.id || 'مستقل'})`;
        if (row.id) {
          void renameWrongImposterTraderInDb(String(row.id), safeFallbackName, dbClient);
        }
        result.push({
          ...row,
          seller_name: safeFallbackName,
          ...('name' in row ? { name: safeFallbackName } : {}),
        });
        return;
      }
    }

    result.push(row);
  });

  if (fakeIdsToDelete.length > 0 && typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    purgeKhaledMohamedFromLocalStorage(fakeIdsToDelete);
  }

  return result;
}

export function reconcileSingleKhaledMahrousTrader<T extends Record<string, any>>(
  row: T | null | undefined,
  dbClient?: any
): T | null {
  if (!row || typeof row !== 'object') return null;
  const cleaned = reconcileKhaledMahrousTraderRecords([row], dbClient);
  return cleaned[0] || null;
}

export function purgeKhaledMohamedFromLocalStorage(explicitDeletedIds: string[] = []): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const deletedIdsSet = new Set<string>(explicitDeletedIds.map(String));

  try {
    const keysToCheck: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k) keysToCheck.push(k);
    }

    // 1. Reconcile all radar_multi_tenant_traders_* keys
    for (const k of keysToCheck) {
      if (!k.startsWith('radar_multi_tenant_traders_')) continue;
      try {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) continue;

        let seenCanonicalA23 = false;
        const nextList: any[] = [];
        for (const t of parsed) {
          if (!t || typeof t !== 'object') continue;
          const isA23 = isKhaledMahrousTrader(t);
          const rawName = t.seller_name ?? t.name ?? '';
          if (isA23) {
            if (seenCanonicalA23) {
              if (t.id) deletedIdsSet.add(String(t.id));
              continue;
            }
            seenCanonicalA23 = true;
            nextList.push({
              ...t,
              seller_name: KHALED_MAHROUS_NAME,
              ...('name' in t ? { name: KHALED_MAHROUS_NAME } : {}),
            });
          } else if (isKhaledMohamedName(rawName)) {
            if (t.id) deletedIdsSet.add(String(t.id));
          } else if (isKhaledMahrousName(rawName)) {
            const sId = extractTraderSellerId(t);
            const fallbackName = sId ? `تاجر (${sId})` : `تاجر (${t.id || 'مستقل'})`;
            nextList.push({
              ...t,
              seller_name: fallbackName,
              ...('name' in t ? { name: fallbackName } : {}),
            });
          } else {
            nextList.push(t);
          }
        }

        const nextRaw = JSON.stringify(nextList);
        if (nextRaw !== raw) {
          localStorage.setItem(k, nextRaw);
        }
      } catch {
        // non-fatal
      }
    }

    // 2. Purge products and inventory linked to any deleted fake trader ID
    deletedIdsSet.forEach((fakeId) => {
      purgeDeletedTraderFromLocalStorageById(fakeId);
    });

    // 3. Invalidate any cached traders / dropdown entries in dataCache containing stale 'خالد محمد'
    for (const k of keysToCheck) {
      if (!k.startsWith('radar_cache_v1_')) continue;
      try {
        const raw = localStorage.getItem(k);
        if (raw && raw.includes(FAKE_KHALED_MOHAMED_NAME)) {
          localStorage.removeItem(k);
        }
      } catch {
        // non-fatal
      }
    }
  } catch {
    // non-fatal
  }
}
