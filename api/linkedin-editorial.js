import { timingSafeEqual } from 'node:crypto';
import { buildArticlePost } from '../core/linkedin_article.js';

import { parseCover, uploadCover } from '../core/linkedin_image.js';

const ORGANIZATION_ID = '145569953';
const TABLE = 'ovc_linkedin_publications';

function authorized(header, secret) {
  if (!secret || secret.length < 32 || typeof header !== 'string') return false;
  const supplied = Buffer.from(header);
  const expected = Buffer.from('Bearer ' + secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function publishingEnabled(env) {
  return env.VERCEL_ENV !== 'production' &&
    env.OVC_LINKEDIN_ISOLATED === 'true' &&
    env.OVC_LINKEDIN_LIVE === 'true' &&
    Boolean(env.OVC_LINKEDIN_ACCESS_TOKEN && env.OVC_LINKEDIN_DB_URL && env.OVC_LINKEDIN_DB_KEY) &&
    /^\d{6}$/.test(env.OVC_LINKEDIN_API_VERSION ?? '');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const env = process.env;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método indisponível.' });
  if (!authorized(req.headers.authorization, env.OVC_LINKEDIN_ADMIN_KEY)) {
    return res.status(401).json({ error: 'Acesso não autorizado ao módulo LinkedIn.' });
  }

  let draft;
  let cover;
  try {
    cover = parseCover(req.body?.coverImage);
    draft = buildArticlePost(req.body ?? {}, ORGANIZATION_ID);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  if (req.body?.action === 'preview') return res.json({ preview: draft.post, publishingEnabled: publishingEnabled(env) });
  if (req.body?.action !== 'publish') return res.status(400).json({ error: 'Ação inválida.' });
  if (!publishingEnabled(env)) {
    return res.status(503).json({ error: 'Envio ao LinkedIn ainda desativado.' });
  }

  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(env.OVC_LINKEDIN_DB_URL, env.OVC_LINKEDIN_DB_KEY, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const key = { organization_id: ORGANIZATION_ID, article_url: draft.key };
  const reservation = await db.from(TABLE).insert({ ...key, status: 'pending' });
  if (reservation.error?.code === '23505') {
    return res.status(409).json({ error: 'Já existe um envio registrado para esta matéria. Confira o registro antes de tentar novamente.' });
  }
  if (reservation.error) return res.status(503).json({ error: 'Registro de envio indisponível.' });

  const headers = {
    Authorization: 'Bearer ' + env.OVC_LINKEDIN_ACCESS_TOKEN,
    'Content-Type': 'application/json',
    'Linkedin-Version': env.OVC_LINKEDIN_API_VERSION,
    'X-Restli-Protocol-Version': '2.0.0'
  };
  if (cover) {
    try {
      draft.post.content.article.thumbnail = await uploadCover({ cover, owner: draft.post.author, headers });
    } catch {
      const released = await db.from(TABLE).delete().match({ ...key, status: 'pending' });
      const message = released.error ? 'A capa falhou. Confira o registro antes de reenviar.' : 'O envio da capa ao LinkedIn falhou.';
      return res.status(502).json({ error: message });
    }
  }

  let status = 'uncertain';
  let postUrn = null;
  let httpStatus = null;
  try {
    const result = await fetch('https://api.linkedin.com/rest/posts', {
      method: 'POST',
      headers,
      body: JSON.stringify(draft.post),
      signal: AbortSignal.timeout(12000)
    });
    httpStatus = result.status;
    postUrn = result.headers.get('x-restli-id');
    if (result.status === 201 && postUrn) status = 'published';
    else if ([400, 401, 403, 404, 422, 429].includes(result.status)) status = 'rejected';
  } catch {
    // A timed-out request can still be accepted by LinkedIn.
  }

  const recorded = await db.from(TABLE).update({ status, post_urn: postUrn, http_status: httpStatus }).match(key);
  if (recorded.error || status === 'uncertain') {
    return res.status(502).json({ error: 'Resultado incerto. Confira a página e o registro antes de reenviar.' });
  }
  if (status === 'rejected') return res.status(502).json({ error: 'LinkedIn rejeitou o envio (HTTP ' + httpStatus + '). Confira o registro antes de tentar novamente.' });
  return res.status(201).json({ postUrn });
}
