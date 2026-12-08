const form = document.querySelector('#article');
const result = document.querySelector('#result');
const buttons = form.querySelectorAll('button');

form.addEventListener('submit', async event => {
  event.preventDefault();
  const action = event.submitter?.value ?? 'preview';
  if (action === 'publish' && !window.confirm('Publicar esta matéria na página do O Valor Capital?')) return;

  const { key, ...draft } = Object.fromEntries(new FormData(form));
  buttons.forEach(button => { button.disabled = true; });
  result.textContent = action === 'preview' ? 'Preparando prévia…' : 'Solicitando publicação…';

  try {
    const response = await fetch('/api/linkedin-editorial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ ...draft, action })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'O módulo não concluiu a operação.');
    const article = data.preview?.content?.article;
    result.textContent = article
      ? [data.preview.commentary, article.title, article.description, article.source].filter(Boolean).join('\n\n')
      : 'Publicado no LinkedIn. Identificador: ' + data.postUrn;
  } catch (error) {
    result.textContent = error.message;
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
});
