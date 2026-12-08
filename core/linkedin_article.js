export function buildArticlePost({ url, title, commentary, description }, organizationId) {
  const text = (value, max, label, required = true) => {
    const cleaned = typeof value === 'string' ? value.trim() : '';
    if ((required && !cleaned) || cleaned.length > max) {
      throw new Error(label + ' inválido.');
    }
    return cleaned;
  };

  let source;
  try {
    source = new URL(url);
  } catch {
    throw new Error('Informe o link público da matéria.');
  }
  if (source.origin !== 'https://www.ovalorcapital.com.br' || source.pathname === '/' ||
      source.username || source.password) {
    throw new Error('Use um link público de matéria do O Valor Capital.');
  }
  const canonical = new URL(source.pathname.replace(/\/$/, ''), source.origin);
  source = new URL(canonical);
  source.searchParams.set('utm_source', 'linkedin');
  source.searchParams.set('utm_medium', 'social');
  source.searchParams.set('utm_campaign', 'ovc_editorial');
  const summary = text(description, 256, 'Descrição', false);

  return {
    key: canonical.href,
    post: {
      author: 'urn:li:organization:' + organizationId,
      commentary: text(commentary, 3000, 'Texto da publicação'),
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      content: { article: { source: source.href, title: text(title, 200, 'Título'), ...(summary ? { description: summary } : {}) } },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false
    }
  };
}
