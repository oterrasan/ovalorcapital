const form = document.querySelector('#article');
const result = document.querySelector('#result');
const buttons = form.querySelectorAll('button');
const publish = form.querySelector('[value=publish]');
const status = document.querySelector('#publication-status');
const coverPreview = document.querySelector('#cover-preview');
let coverUrl;
let canPublish = false;

function readCover(file) {
  if (!file?.size) return Promise.resolve(undefined);
  if (file.size > 2 * 1024 * 1024) throw new Error('A capa deve ter até 2 MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Não foi possível ler a capa.'));
    reader.readAsDataURL(file);
  });
}

form.addEventListener('input', () => {
  if (coverUrl) URL.revokeObjectURL(coverUrl);
  coverUrl = undefined;
  coverPreview.hidden = true;
  canPublish = false;
  publish.disabled = true;
  status.textContent = 'Gere uma nova prévia para verificar a publicação.';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const action = event.submitter?.value ?? 'preview';
  if (action === 'publish' && (!canPublish || !window.confirm('Publicar esta matéria na página do O Valor Capital?'))) return;

  const { key, ...draft } = Object.fromEntries(new FormData(form));
  delete draft.cover;
  const cover = form.elements.cover.files[0];
  canPublish = false;
  buttons.forEach(button => { button.disabled = true; });
  result.textContent = action === 'preview' ? 'Preparando prévia…' : 'Solicitando publicação…';

  try {
    const coverImage = await readCover(cover);
    const response = await fetch('/api/linkedin-editorial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ ...draft, action, coverImage })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'O módulo não concluiu a operação.');
    const article = data.preview?.content?.article;
    if (article) {
      const unchanged = Object.entries({ key, ...draft }).every(([name, value]) => form.elements[name].value === value) &&
        form.elements.cover.files[0] === cover;
      if (unchanged && coverImage) {
        if (coverUrl) URL.revokeObjectURL(coverUrl);
        coverUrl = URL.createObjectURL(cover);
        coverPreview.src = coverUrl;
        coverPreview.hidden = false;
      }
      canPublish = data.publishingEnabled === true && unchanged;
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
