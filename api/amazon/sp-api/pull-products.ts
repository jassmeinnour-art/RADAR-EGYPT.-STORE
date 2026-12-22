import crypto from 'node:crypto';

function pickFirstNonEmpty(...values: Array<unknown>): string {
  for (const val of values) {
    if (val !== undefined && val !== null) {
      const str = String(val).trim();
      if (str.length > 0 && str !== 'undefined' && str !== 'null') {
        return str;
      }
    }
  }
  return '';
}

function isFakeServerlessProductRecord(p: { id?: unknown; sku?: unknown; title?: unknown } | null | undefined): boolean {
  if (!p) return true;
  const id = String(p.id || '').trim();
  const sku = String(p.sku || '').trim().toUpperCase();
  const title = String(p.title || '');
  return (
    id.startsWith('sp-KHL-') ||
    sku.startsWith('KHL-SKU') ||
    sku.startsWith('DEMO') ||
    sku.startsWith('TEST') ||
    title.includes('طقم أول جرايت تركي') ||
    title.includes('طقم أواني جرانيت تركي') ||
    title.includes('جرايت تركي') ||
    title.includes('قلاية هوائية ذكية سعة 5.5 لتر')
  );
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function buildSpApiHeaders(params: {
  method: 'GET' | 'POST';
  url: string;
  accessToken: string;
  region: string;
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;
  awsSessionToken?: string;
  applicationId?: string;
  body?: string;
}): Record<string, string> {
  const parsedUrl = new URL(params.url);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    'x-amz-access-token': params.accessToken,
    'x-amz-date': amzDate,
    'Accept': 'application/json',
    'User-Agent': params.applicationId
      ? `MerchantRadarEgypt/2.5.0 (AppId=${params.applicationId}; Language=Node.js)`
      : 'MerchantRadarEgypt/2.5.0 (Language=Node.js)',
  };

  if (params.awsSessionToken) {
    headers['x-amz-security-token'] = params.awsSessionToken;
  }

  if (params.awsAccessKeyId && params.awsSecretAccessKey) {
    const signHeadersMap: Record<string, string> = {
      host: parsedUrl.host,
      'x-amz-access-token': params.accessToken,
      'x-amz-date': amzDate,
    };
    if (params.awsSessionToken) {
      signHeadersMap['x-amz-security-token'] = params.awsSessionToken;
    }

    const sortedKeys = Object.keys(signHeadersMap).sort();
    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${signHeadersMap[k].trim().replace(/\s+/g, ' ')}\n`)
      .join('');
    const signedHeaders = sortedKeys.join(';');

    const canonicalUri =
      parsedUrl.pathname
        .split('/')
        .map((seg) => encodeRfc3986(decodeURIComponent(seg)))
        .join('/') || '/';

    const queryPairs: Array<[string, string]> = [];
    parsedUrl.searchParams.forEach((value, key) => {
      queryPairs.push([encodeRfc3986(key), encodeRfc3986(value)]);
    });
    queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const canonicalQueryString = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

    const payloadHash = sha256Hex(params.body || '');
    const canonicalRequest = [
      params.method.toUpperCase(),
      canonicalUri,
      canonicalQueryString,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');

    const service = 'execute-api';
    const credentialScope = `${dateStamp}/${params.region}/${service}/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n');

    const kDate = hmacSha256(`AWS4${params.awsSecretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, params.region);
    const kService = hmacSha256(kRegion, service);
    const kSigning = hmacSha256(kService, 'aws4_request');
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

    headers['Authorization'] =
      `AWS4-HMAC-SHA256 Credential=${params.awsAccessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  }

  return headers;
}

function getSupabaseAdminCreds(): { url: string; key: string } | null {
  const supabaseUrl = pickFirstNonEmpty(process.env.SUPABASE_URL, process.env.VITE_SUPABASE_URL);
  const serviceKey = pickFirstNonEmpty(
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_ANON_KEY,
    process.env.VITE_SUPABASE_ANON_KEY
  );
  if (!supabaseUrl || !serviceKey) return null;
  return { url: supabaseUrl.replace(/\/+$/, ''), key: serviceKey };
}

async function fetchSupabaseSettingsRow(): Promise<Record<string, any>> {
  const sb = getSupabaseAdminCreds();
  if (!sb) return {};
  try {
    const res = await fetch(`${sb.url}/rest/v1/settings?select=*&limit=25`, {
      headers: {
        apikey: sb.key,
        Authorization: `Bearer ${sb.key}`,
      },
    });
    if (!res.ok) return {};
    const rows = await res.json();
    if (!Array.isArray(rows)) return {};
    const merged: Record<string, any> = {};
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      if (typeof row.key === 'string' && row.value) merged[row.key.trim()] = row.value;
      for (const [k, v] of Object.entries(row)) {
        if (v !== undefined && v !== null && String(v).trim() !== '' && merged[k] === undefined) {
          merged[k] = v;
        }
      }
    }
    return merged;
  } catch {
    return {};
  }
}

async function fetchSupabaseTraderRow(candidates: string[]): Promise<Record<string, any> | null> {
  const sb = getSupabaseAdminCreds();
  if (!sb || candidates.length === 0) return null;
  for (const cand of candidates) {
    if (!cand || cand === 'all') continue;
    try {
      const byIdRes = await fetch(
        `${sb.url}/rest/v1/traders?id=eq.${encodeURIComponent(cand)}&select=*&limit=1`,
        {
          headers: {
            apikey: sb.key,
            Authorization: `Bearer ${sb.key}`,
          },
        }
      );
      if (byIdRes.ok) {
        const rows = await byIdRes.json();
        if (Array.isArray(rows) && rows[0]) return rows[0];
      }

      const bySellerRes = await fetch(
        `${sb.url}/rest/v1/traders?seller_id=eq.${encodeURIComponent(cand)}&select=*&limit=10`,
        {
          headers: {
            apikey: sb.key,
            Authorization: `Bearer ${sb.key}`,
          },
        }
      );
      if (bySellerRes.ok) {
        const rows = await bySellerRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          return (
            rows.find((r: any) => r?.seller_name === 'خالد محروس') ||
            rows.find((r: any) => !String(r?.seller_name || '').includes('خالد محمد')) ||
            rows[0]
          );
        }
      }
    } catch {
      // ignore and continue
    }
  }
  return null;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-user-id');

  if (req.method === 'OPTIONS') {
    return res.status(200).end('ok');
  }

  let body: Record<string, any> = {};
  if (req.body) {
    try {
      body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
    } catch {
      body = {};
    }
  }
  const query = req.query || {};
  const b: Record<string, any> = { ...query, ...body };
  const s = await fetchSupabaseSettingsRow();

  const lookupCandidates = Array.from(
    new Set(
      [b.traderId, b.sellerId, b.merchantId]
        .map((v) => String(v || '').trim())
        .filter((v) => Boolean(v) && v !== 'all')
    )
  );
  const dbTrader = await fetchSupabaseTraderRow(lookupCandidates);

  const clientId = pickFirstNonEmpty(
    b.clientId,
    b.client_id,
    s.client_id,
    s.clientId,
    s.CLIENT_ID,
    s.amazon_client_id,
    s.AMAZON_CLIENT_ID,
    s.sp_api_client_id,
    s.SP_API_CLIENT_ID,
    process.env.AMAZON_CLIENT_ID,
    process.env.CLIENT_ID,
    process.env.SP_API_CLIENT_ID,
    process.env.LWA_CLIENT_ID
  );

  const clientSecret = pickFirstNonEmpty(
    b.clientSecret,
    b.client_secret,
    s.client_secret,
    s.clientSecret,
    s.CLIENT_SECRET,
    s.amazon_client_secret,
    s.AMAZON_CLIENT_SECRET,
    s.sp_api_client_secret,
    s.SP_API_CLIENT_SECRET,
    process.env.AMAZON_CLIENT_SECRET,
    process.env.CLIENT_SECRET,
    process.env.SP_API_CLIENT_SECRET,
    process.env.LWA_CLIENT_SECRET
  );

  const applicationId = pickFirstNonEmpty(
    b.applicationId,
    b.appId,
    s.application_id,
    s.applicationId,
    s.app_id,
    s.appId,
    process.env.AMAZON_APP_ID,
    process.env.AMAZON_APPLICATION_ID,
    process.env.APP_ID,
    process.env.SP_API_APP_ID
  );

  const refreshToken = pickFirstNonEmpty(
    dbTrader?.amazon_refresh_token,
    dbTrader?.refresh_token,
    dbTrader?.api_keys?.amazon?.refreshToken,
    dbTrader?.api_keys?.amazon?.refresh_token,
    b.refreshToken,
    b.refresh_token,
    s.refresh_token,
    s.refreshToken,
    process.env.AMAZON_REFRESH_TOKEN,
    process.env.SP_API_REFRESH_TOKEN
  );

  const sellerId = pickFirstNonEmpty(
    dbTrader?.seller_id,
    dbTrader?.seller_ids?.amazon,
    b.sellerId,
    b.merchantId,
    s.seller_id,
    s.sellerId,
    process.env.AMAZON_SELLER_ID,
    process.env.SELLER_ID
  );

  const explicitMarketplaceId = pickFirstNonEmpty(b.marketplaceId, b.MarketplaceId, b.marketplace_id);
  let effectiveMarketplaceId =
    pickFirstNonEmpty(
      explicitMarketplaceId,
      dbTrader?.marketplace_id,
      s.marketplace_id,
      s.marketplaceId,
      s.MARKETPLACE_ID,
      process.env.AMAZON_MARKETPLACE_ID,
      process.env.MARKETPLACE_ID
    ) || 'A2VIGQ35RCS4UG';

  const traderId = pickFirstNonEmpty(dbTrader?.id, b.traderId, b.merchantId, sellerId);

  const awsAccessKeyId = pickFirstNonEmpty(
    b.awsAccessKeyId,
    s.aws_access_key_id,
    s.AWS_ACCESS_KEY_ID,
    process.env.SP_API_AWS_ACCESS_KEY_ID,
    process.env.AWS_ACCESS_KEY_ID,
    process.env.AMAZON_AWS_ACCESS_KEY_ID
  );

  const awsSecretAccessKey = pickFirstNonEmpty(
    b.awsSecretAccessKey,
    s.aws_secret_access_key,
    s.AWS_SECRET_ACCESS_KEY,
    process.env.SP_API_AWS_SECRET_ACCESS_KEY,
    process.env.SP_API_AWS_SECRET_KEY,
    process.env.AWS_SECRET_ACCESS_KEY,
    process.env.AMAZON_AWS_SECRET_ACCESS_KEY
  );

  const awsSessionToken = pickFirstNonEmpty(
    b.awsSessionToken,
    s.aws_session_token,
    process.env.AWS_SESSION_TOKEN
  );

  if (!refreshToken) {
    return res.status(400).json({
      success: false,
      stage: 'credentials',
      error: 'missing_refresh_token',
      message: 'لم يتم إدخال Refresh Token في كارت التاجر.',
    });
  }

  if (!sellerId) {
    return res.status(400).json({
      success: false,
      stage: 'credentials',
      error: 'missing_seller_id',
      message: 'يرجى إدخال Seller ID في كارت التاجر.',
    });
  }

  if (!clientId || !clientSecret) {
    return res.status(400).json({
      success: false,
      stage: 'credentials',
      error: 'missing_client_credentials',
      message: 'بيانات التطبيق (Client ID / Client Secret) غير موجودة في الإعدادات أو متغيرات البيئة.',
    });
  }

  // 1. Exchange Refresh Token via POST https://api.amazon.com/auth/o2/token
  let accessToken = '';
  try {
    const lwaParams = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    });

    const lwaRes = await fetch('https://api.amazon.com/auth/o2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'Accept': 'application/json',
      },
      body: lwaParams.toString(),
    });

    const lwaText = await lwaRes.text();
    let lwaJson: any = null;
    try {
      lwaJson = lwaText ? JSON.parse(lwaText) : null;
    } catch {
      lwaJson = null;
    }

    if (!lwaRes.ok) {
      const errCode = String(lwaJson?.error || `http_${lwaRes.status}`);
      const errDesc = String(lwaJson?.error_description || lwaJson?.message || lwaText).trim();
      return res.status(lwaRes.status >= 400 ? lwaRes.status : 502).json({
        success: false,
        stage: 'lwa_token_exchange',
        method: 'POST',
        endpoint: 'https://api.amazon.com/auth/o2/token',
        httpStatus: lwaRes.status,
        error: errCode,
        error_description: errDesc,
        amazonResponse: lwaJson || lwaText,
        message: `خطأ من أمازون LWA (${lwaRes.status} - ${errCode}): ${errDesc}`,
      });
    }

    accessToken = String(lwaJson?.access_token || '');
    if (!accessToken) {
      return res.status(502).json({
        success: false,
        stage: 'lwa_token_exchange',
        error: 'empty_access_token',
        amazonResponse: lwaJson || lwaText,
        message: 'لم يرجع خادم Amazon LWA رمز access_token صالح',
      });
    }
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      stage: 'lwa_token_exchange',
      error: 'network_error',
      message: `تعذر الاتصال بخادم Amazon LWA: ${err?.message || 'Network Error'}`,
    });
  }

  // Regional SP-API host & AWS SigV4 region
  const regionRaw = pickFirstNonEmpty(b.region, s.region, process.env.AMAZON_REGION, 'eu-west-1').toLowerCase();
  let awsRegion = 'eu-west-1';
  let spHost = 'https://sellingpartnerapi-eu.amazon.com';
  const mktUpperInit = effectiveMarketplaceId.toUpperCase();

  if (regionRaw === 'us-east-1' || regionRaw === 'na' || mktUpperInit === 'ATVPDKIKX0DER' || mktUpperInit === 'A2EUQ1WTGCTBG2') {
    awsRegion = 'us-east-1';
    spHost = 'https://sellingpartnerapi-na.amazon.com';
  } else if (regionRaw === 'us-west-2' || regionRaw === 'fe' || mktUpperInit === 'A1VC38T7YXB528' || mktUpperInit === 'A39IBJ37TRP1C6') {
    awsRegion = 'us-west-2';
    spHost = 'https://sellingpartnerapi-fe.amazon.com';
  }

  const fetchListingsForMarketplace = async (
    targetMktId: string
  ): Promise<{ items: any[]; errorPayload?: { status: number; body: any } }> => {
    const mktItems: any[] = [];
    let pageToken: string | null = null;
    let pages = 0;

    do {
      const qs = new URLSearchParams({
        marketplaceIds: targetMktId,
        includedData: 'summaries,offers,fulfillmentAvailability,attributes',
        pageSize: '20',
      });
      if (pageToken) qs.set('pageToken', pageToken);

      const spApiUrl = `${spHost}/listings/2021-08-01/items/${encodeURIComponent(sellerId)}?${qs.toString()}`;
      const spHeaders = buildSpApiHeaders({
        method: 'GET',
        url: spApiUrl,
        accessToken,
        region: awsRegion,
        awsAccessKeyId,
        awsSecretAccessKey,
        awsSessionToken,
        applicationId,
      });

      const listingsRes = await fetch(spApiUrl, {
        method: 'GET',
        headers: spHeaders,
      });

      const rawText = await listingsRes.text();
      let listingsData: any = null;
      try {
        listingsData = rawText ? JSON.parse(rawText) : null;
      } catch {
        listingsData = null;
      }

      if (!listingsRes.ok) {
        const firstErr = Array.isArray(listingsData?.errors) ? listingsData.errors[0] : null;
        const errCode = String(firstErr?.code || listingsData?.error || `http_${listingsRes.status}`);
        const errMsg = String(
          firstErr?.message ||
            listingsData?.message ||
            listingsData?.error_description ||
            rawText ||
            listingsRes.statusText
        ).trim();
        const errDetails = String(firstErr?.details || '').trim();

        return {
          items: mktItems,
          errorPayload: {
            status: listingsRes.status >= 400 && listingsRes.status < 600 ? listingsRes.status : 502,
            body: {
              success: false,
              stage: 'sp_api_listings',
              method: 'GET',
              endpoint: spApiUrl,
              httpStatus: listingsRes.status,
              marketplaceId: targetMktId,
              sigV4Signed: Boolean(awsAccessKeyId && awsSecretAccessKey),
              error: errCode,
              details: errDetails,
              amazonResponse: listingsData || rawText,
              amazonError: {
                code: errCode,
                message: errMsg,
                details: errDetails,
                httpStatus: listingsRes.status,
              },
              message: `خطأ من Amazon SP-API (${listingsRes.status} - ${errCode}): ${errMsg}${errDetails ? ` — ${errDetails}` : ''}`,
            },
          },
        };
      }

      if (Array.isArray(listingsData?.items)) {
        mktItems.push(...listingsData.items);
      }
      pageToken = listingsData?.pagination?.nextToken ? String(listingsData.pagination.nextToken) : null;
      pages++;
    } while (pageToken && pages < 50);

    return { items: mktItems };
  };

  // 2. Fetch Listings via STRICTLY GET /listings/2021-08-01/items/{sellerId}
  const items: any[] = [];
  try {
    const primaryRes = await fetchListingsForMarketplace(effectiveMarketplaceId);
    if (primaryRes.errorPayload) {
      return res.status(primaryRes.errorPayload.status).json(primaryRes.errorPayload.body);
    }
    items.push(...primaryRes.items);

    if (
      items.length === 0 &&
      !explicitMarketplaceId &&
      awsRegion === 'eu-west-1' &&
      effectiveMarketplaceId.toUpperCase() !== 'A2VIGQ35RCS4UG'
    ) {
      const uaeRes = await fetchListingsForMarketplace('A2VIGQ35RCS4UG');
      if (!uaeRes.errorPayload && uaeRes.items.length > 0) {
        effectiveMarketplaceId = 'A2VIGQ35RCS4UG';
        items.push(...uaeRes.items);
      }
    }
  } catch (err: any) {
    return res.status(502).json({
      success: false,
      stage: 'sp_api_listings',
      error: 'network_error',
      message: `تعذر الاتصال بـ Amazon SP-API: ${err?.message || 'Network Error'}`,
    });
  }

  // 3. Enrich Catalog metadata via STRICTLY GET /catalog/2022-04-01/items in parallel batches of 3
  const catalogByAsin = new Map<string, any>();
  const uniqueAsins = Array.from(
    new Set(
      items
        .map((it: any) => {
          const summary = Array.isArray(it?.summaries)
            ? it.summaries.find((sm: any) => sm?.marketplaceId === effectiveMarketplaceId) || it.summaries[0]
            : null;
          return String(
            summary?.asin ||
              it?.attributes?.externally_assigned_product_identifier?.[0]?.value ||
              ''
          )
            .trim()
            .toUpperCase();
        })
        .filter((a: string) => /^[A-Z0-9]{8,14}$/.test(a))
    )
  );

  const asinChunks: string[][] = [];
  for (let i = 0; i < uniqueAsins.length; i += 20) {
    asinChunks.push(uniqueAsins.slice(i, i + 20));
  }

  for (let i = 0; i < asinChunks.length; i += 3) {
    const wave = asinChunks.slice(i, i + 3);
    await Promise.all(
      wave.map(async (chunk) => {
        try {
          const catQs = new URLSearchParams({
            marketplaceIds: effectiveMarketplaceId,
            identifiers: chunk.join(','),
            identifiersType: 'ASIN',
            includedData: 'images,summaries,attributes',
          });
          const catUrl = `${spHost}/catalog/2022-04-01/items?${catQs.toString()}`;
          const catHeaders = buildSpApiHeaders({
            method: 'GET',
            url: catUrl,
            accessToken,
            region: awsRegion,
            awsAccessKeyId,
            awsSecretAccessKey,
            awsSessionToken,
            applicationId,
          });

          const catRes = await fetch(catUrl, { method: 'GET', headers: catHeaders });
          if (catRes.ok) {
            const catJson = await catRes.json();
            for (const c of catJson?.items || []) {
              if (c?.asin) catalogByAsin.set(String(c.asin).trim().toUpperCase(), c);
            }
          }
        } catch {
          // non-fatal
        }
      })
    );
  }

  const mktUpper = effectiveMarketplaceId.toUpperCase();
  const amazonDomain =
    mktUpper === 'A2VIGQ35RCS4UG'
      ? 'amazon.ae'
      : mktUpper === 'A17E79C6D8DWNP'
      ? 'amazon.sa'
      : mktUpper === 'ATVPDKIKX0DER'
      ? 'amazon.com'
      : mktUpper === 'A1F83G8C2ARO7P'
      ? 'amazon.co.uk'
      : 'amazon.eg';

  const nowIso = new Date().toISOString();
  const formattedRaw = items
    .map((item: any) => {
      const summary = Array.isArray(item?.summaries)
        ? item.summaries.find((sm: any) => sm?.marketplaceId === effectiveMarketplaceId) || item.summaries[0] || {}
        : {};
      const offer = Array.isArray(item?.offers)
        ? item.offers.find((o: any) => o?.marketplaceId === effectiveMarketplaceId && o?.offerType === 'B2C') ||
          item.offers.find((o: any) => o?.offerType === 'B2C') ||
          item.offers[0] ||
          {}
        : {};
      const attrOffer = item?.attributes?.purchasable_offer?.[0];
      const fallbackPrice =
        attrOffer?.our_price?.[0]?.schedule?.[0]?.value_with_tax ??
        attrOffer?.discounted_price?.[0]?.schedule?.[0]?.value_with_tax ??
        item?.attributes?.list_price?.[0]?.value ??
        0;
      const rawPrice = Number(offer.price?.amount ?? fallbackPrice ?? 0);

      const availList = Array.isArray(item?.fulfillmentAvailability)
        ? item.fulfillmentAvailability
        : Array.isArray(item?.attributes?.fulfillment_availability)
        ? item.attributes.fulfillment_availability
        : [];
      let totalQty = 0;
      let hasQty = false;
      for (const av of availList) {
        if (av && av.quantity !== undefined && av.quantity !== null && av.quantity !== '') {
          const q = Number(av.quantity);
          if (Number.isFinite(q) && q >= 0) {
            totalQty += Math.round(q);
            hasQty = true;
          }
        }
      }

      const asin = String(
        summary.asin ||
          item?.attributes?.externally_assigned_product_identifier?.[0]?.value ||
          ''
      )
        .trim()
        .toUpperCase();
      const sku = String(item.sku || asin || '').trim();
      const catItem = asin ? catalogByAsin.get(asin) : undefined;
      const catSummary = Array.isArray(catItem?.summaries)
        ? catItem.summaries.find((sm: any) => sm?.marketplaceId === effectiveMarketplaceId) || catItem.summaries[0] || {}
        : {};
      const catImage =
        catItem?.images?.[0]?.images?.[0]?.link ||
        catItem?.images?.find((imgSet: any) => Array.isArray(imgSet?.images) && imgSet.images.length > 0)?.images?.[0]
          ?.link ||
        '';
      const imageUrl = String(
        summary.mainImage?.link ||
          catImage ||
          (asin ? `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg` : '')
      ).trim();

      return {
        id: `sp-${sku || asin}`,
        trader_id: traderId,
        sellerId,
        sku,
        asin,
        title: String(
          summary.itemName || catSummary.itemName || item?.attributes?.item_name?.[0]?.value || sku || asin
        ).trim(),
        price: Number.isFinite(rawPrice) ? Math.round(rawPrice * 100) / 100 : 0,
        stock: hasQty ? totalQty : 0,
        platform: 'amazon',
        image: imageUrl,
        image_url: imageUrl,
        product_url: asin ? `https://www.${amazonDomain}/dp/${asin}` : '',
        updated_at: nowIso,
      };
    })
    .filter((p) => Boolean(p.sku) && !isFakeServerlessProductRecord(p));

  const dedupMap = new Map<string, (typeof formattedRaw)[number]>();
  for (const p of formattedRaw) {
    dedupMap.set(p.sku.toUpperCase(), p);
  }
  const formattedProducts = Array.from(dedupMap.values());

  return res.status(200).json({
    success: true,
    source: 'sp_api_live',
    marketplaceId: effectiveMarketplaceId,
    sellerId,
    total: formattedProducts.length,
    products: formattedProducts,
    message:
      formattedProducts.length > 0
        ? `تم سحب ${formattedProducts.length} منتج حقيقي مباشرة من Amazon SP-API`
        : 'تم الاتصال بـ Amazon SP-API بنجاح ولكن لا توجد منتجات مدرجة على هذا الحساب حالياً (0 منتجات).',
  });
}
