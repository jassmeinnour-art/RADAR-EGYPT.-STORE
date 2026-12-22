import type { Request, Response } from 'express';

export default async function handler(req: any, res: any) {
  // Ensure response header is always JSON
  if (typeof res.setHeader === 'function') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const { name, email, seller_id, platform = 'amazon_sp_api', category = 'عام', marketplace = 'EG' } = body;

    if (req.method === 'GET') {
      return res.status(200).json({
        success: true,
        message: 'جاهزية خادم ربط المتاجر (Connect Store Serverless API Active)',
        timestamp: new Date().toISOString(),
      });
    }

    if (!email || !seller_id) {
      return res.status(400).json({
        success: false,
        error: 'يرجى إدخال البريد الإلكتروني للمتجر ومعرّف التاجر (Seller ID)',
      });
    }

    const traderId = `TRD-${Date.now().toString().slice(-5)}`;
    const traderName = name?.trim() || `متجر التاجر (${seller_id})`;

    return res.status(200).json({
      success: true,
      message: `تم ربط متجر (${traderName}) بنجاح — اسحب المنتجات من أمازون لبدء المزامنة`,
      products_count: 0,
      trader: {
        id: traderId,
        name: traderName,
        email,
        platform,
        seller_id,
        category,
        marketplace,
        is_connected: true,
        sync_status: 'Connected',
        last_sync_at: new Date().toISOString(),
        products_count: 0,
        low_stock_count: 0,
      },
      products: [],
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'خطأ غير متوقع في سيرفر ربط المتجر',
    });
  }
}
