import app from '../server';

// Dedicated Vercel serverless entrypoint for /api/image-competitor-search
// Prevents POST /api/image-competitor-search from falling through to index.html (HTTP 405).
export const config = {
  api: {
    bodyParser: false,
  },
};

export default app;
