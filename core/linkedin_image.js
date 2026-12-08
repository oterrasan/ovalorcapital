const MAX_BYTES = 2 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

export function parseCover(value) {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_BYTES / 3) * 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('Capa inválida. Use JPEG ou PNG de até 2 MB.');
  }

  const bytes = Buffer.from(value, 'base64');
  if (bytes.length <= MAX_BYTES && bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { bytes, type: 'image/png' };
  }
  if (bytes.length <= MAX_BYTES && bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) {
    return { bytes, type: 'image/jpeg' };
  }
  throw new Error('Capa inválida. Use JPEG ou PNG de até 2 MB.');
}

export async function uploadCover({ cover, owner, headers }) {
  const init = await fetch('https://api.linkedin.com/rest/images?action=initializeUpload', {
    method: 'POST',
    headers,
    body: JSON.stringify({ initializeUploadRequest: { owner } }),
    signal: AbortSignal.timeout(8000)
  });
  if (!init.ok) throw new Error('LinkedIn recusou a inicialização da capa.');

  const { value } = await init.json();
  const url = new URL(value?.uploadUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !['www.linkedin.com', 'dms.licdn.com'].includes(url.hostname) ||
      !/^urn:li:image:[\w-]+$/.test(value?.image ?? '')) {
    throw new Error('LinkedIn retornou um destino inválido para a capa.');
  }

  const upload = await fetch(url, {
    method: 'PUT',
    headers: { Authorization: headers.Authorization, 'Content-Type': cover.type },
    body: cover.bytes,
    redirect: 'error',
    signal: AbortSignal.timeout(12000)
  });
  if (!upload.ok) throw new Error('LinkedIn recusou o upload da capa.');
  return value.image;
}
