const form = document.querySelector('#article');
const result = document.querySelector('#result');
const buttons = form.querySelectorAll('button');
const publish = form.querySelector('[value=publish]');
const status = document.querySelector('#publication-status');
let canPublish = false;

form.addEventListener('input', () => {
  canPublish = false;
  publish.disabled = true;
  status.textContent = 'Gere uma nova prévia para verificar a publicação.';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const action = event.submitter?.value ?? 'preview';
  if (action === 'publish' && (!canPublish || !window.confirm('Publicar esta matéria na página do O Valor Capital?'))) return;

  const { key, ...draft } = Object.fromEntries(new FormData(form));
  canPublish = false;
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
    if (article) {
      canPublish = data.publishingEnabled === true &&
        Object.entries({ key, ...draft }).every(([name, value]) => form.elements[name].value === value);
      status.textContent = canPublish
        ? 'Publicação disponível no ambiente isolado.'
        : 'Publicação indisponível. A prévia pode ser usada normalmente.';
    } else {
      status.textContent = 'Gere uma nova prévia para preparar outro envio.';
    }
    result.textContent = article
      ? [data.preview.commentary, article.title, article.description, article.source].filter(Boolean).join('\n\n')
      : 'Publicado no LinkedIn. Identificador: ' + data.postUrn;
  } catch (error) {
    status.textContent = 'Gere uma nova prévia para verificar a publicação.';
    result.textContent = error.message;
  } finally {
    buttons.forEach(button => { button.disabled = button === publish && !canPublish; });
  }
});
