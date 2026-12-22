import { createClient } from "@supabase/supabase-js";

const supabase = createClient("https://yntwvfcxjardzafdqanj.supabase.co", process.env.SUPABASE_KEY || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InludHd2ZmN4amFyZHphZmRxYW5qIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc4MDM1NTMwMywiZXhwIjoyMDk1OTMxMzAzfQ.BX1N_0wHoICwK5V8-96KXaMMbA8tQManVelxS1-pO40");

const hoje = () => new Date().toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

// PROMPT OFICIAL OVC — APROVADO PELO DONO EM 22/12/2026 — VERSÃO OVC V9.2 — NÃO ALTERAR SEM AUTORIZAÇÃO
//
// 22/12/2026 — V9.1 → V9.2, AUTORIZADA EXPLICITAMENTE POR ROBERTO NESTA
// CONVERSA (respondeu "TODOS" quando perguntado qual prompt estava errado):
// "e sinceramente o prompt está errado, nao está funcionando! eu fiz o
// teste. enquanto eu estava pegando os conteudos e jogando manualmente no
// gemini pedindo pra ele o que eu queria, os acessos do portal mais do que
// duplicaram, tem uns 4 dias que deixei de fazer isso e os acessos voltaram
// ser muito baixos" — o prazo de "uns 4 dias" bate em cheio com a data da
// consolidação V9.0→V9.1 acima (18/12/2026), que tirou toda exigência de
// estrutura/profundidade do prompt pra não barrar canais de fonte curta.
// Roberto colou 6 variantes reais de prompt que usava manualmente no
// Gemini (a mais recente rotulada por ele "Ultimo prompt mais seco") —
// comparação linha a linha contra o prompt em produção achou 1
// contradição clara e repetida nas 6 variantes (fechamento do artigo:
// Roberto sempre pede frase final em negrito, memorável; o prompt em
// produção dizia o oposto — "nunca conclusão") e 3 lacunas reais (sem
// <h2> nunca, sem <ul>/<table> nunca, sem meta de profundidade — só
// "nunca enchimento", que deixa muita pauta rica parar em 2 parágrafos).
// Confirmado por leitura de código antes de mexer: validar() (api/
// run_portal.js) não bloqueia <h2>/<ul>/<table> (só olha <p>); o CSS de
// public/js/internal-page-v2.js já tem estilo pronto pra h2/ul/blockquote
// (nunca usado até aqui); renderArticleHeroServer() já fecha o float da
// foto no FIM do artigo (o clear:both pedido por Roberto é um problema
// DIFERENTE — colisão no MEIO do artigo quando uma <ul>/<table> aparece
// cedo, ainda dentro da área da foto flutuante). Mudança real: (1) VOZ
// ganha "Posição Zero" explícita (40-60 palavras no 1º parágrafo); (2)
// instrução de aproveitar profundidade real do INPUT com até 4 <h2>
// quando o material sustentar — TESTADO AO VIVO contra 2 matérias reais
// (Agência Brasil): uma 1ª versão desse texto causou REGRESSÃO real (o
// modelo passou a recusar um item curto e legítimo com INCONSISTENCIA por
// "não atingir volume mínimo" — nunca foi a intenção); corrigido deixando
// explícito que tamanho NUNCA é motivo de reprovação, só o critério
// original da MISSÃO vale — reteste confirmou os 2 itens passando, o
// curto sem recusa e o denso com 3 h2 reais; (3) <ul>/<table> com
// clear:both antes, quando há dado comparável; (4) fechamento revertido
// pra frase em <strong>negrito</strong>, nunca mais "é um fato — nunca
// conclusão" (contradição real corrigida); (5) TITULO ganhou alvo 55-68
// chars (mantendo o teto de 100 já existente, sem mexer no validador).
// ZERO mudança em: MISSÃO/INCONSISTENCIA, as 6 TRAVAS ABSOLUTAS, SEO,
// CATEGORIA/CATEGORIA_CONFIRMADA/SUBCATEGORIA, compatibilidade com
// parse() e com validar()/validarBrasilOn() (ambos lidos e confirmados
// compatíveis antes desta edição).
//
// 18/12/2026 — V9.0 → V9.1, AUTORIZADA EXPLICITAMENTE POR ROBERTO NESTA
// CONVERSA: "Esse prompt vai rodar em 100% do portal. Tire a trava de
// quantidade mínima de caracteres, pois isso irá barrar." Mudança real:
// (1) MISSÃO não exige mais 2.500 chars de texto puro pra devolver
// INCONSISTENCIA — só exige um fato real mínimo (quem/o quê/quando); (2)
// VOZ troca "Mínimo 8 parágrafos" por "tamanho é o que o INPUT sustenta,
// nunca enchimento artificial"; (3) rewritePortal()/rewriteEsportes()
// removeram o gate mecânico auditOptions{minChars:1800,minParagraphs:8}
// (auditarConteudoOVC), que rejeitava e tentava reescrever/descartava
// qualquer conteúdo abaixo disso — mesma causa raiz já documentada em
// 19-20/08/2026 pro Radar do Esporte ("quase todo candidato virava
// INCONSISTENCIA"); (4) api/run_portal.js: os canais Brasil On, Jovem Pan
// Política, Internacional, Economia/Mercado, Fofocas/Giro e os 2 canais
// de esporte, que até aqui usavam cada um seu próprio kernel
// (rewriteBrasilOn/rewriteJovempanPolitica/rewriteInternacional/
// rewriteEconomia/rewriteFofocas/rewriteEsportesCurtinha), passaram a usar
// rewritePortal() (este MASTER_PROMPT) — "100% do portal" cumprido. Esses
// kernels próprios ficaram SEM NENHUM CALLER (não deletados, por
// segurança — reverter é só trocar o nome da chamada de volta).
// validarBrasilOn() (api/run_portal.js) teve a exigência de assinatura
// "Redação OVC" e de 8+ hashtags removida, porque o MASTER_PROMPT proíbe
// as duas (TRAVA #5, "portal não fala de si mesmo") — sem essa remoção,
// 100% do conteúdo desses canais seria reprovado na validação.
//
// 14/12/2026 — REESCRITA DA VOZ EDITORIAL (V8.1 → V9.0), AUTORIZADA
// EXPLICITAMENTE POR ROBERTO NESTA CONVERSA, depois de várias rodadas de
// ajuste de um prompt próprio dele (testado 3-4 dias direto no Gemini,
// revisado em conjunto com críticas técnicas do próprio Gemini sobre
// contradições internas, risco jurídico e ambiguidade). Mudança real:
// (1) saiu a regra de "isenção política/mesmo rigor para PT e PL" — o
// dono foi explícito e repetido: "não temos políticos de estimação...
// mas repudiamos tudo que é de esquerda, Lula, Dilma, Janja, Janones,
// tudo que é petista ou pauta progressista" — substituída por posição
// editorial aberta contra essa pauta, sempre apoiada em fato real (a
// trava de alucinação abaixo não mudou: fato inventado invalida a
// matéria do mesmo jeito, para qualquer lado); (2) tom geral mais
// incisivo ("bata em ideia, contradição, privilégio e ineficiência
// institucional — nunca em pessoa física sem lastro documental"); (3)
// a trava de crime ganhou o mecanismo prático do "suposto/suposta" para
// fato ainda sem condenação, em vez de só proibir a afirmação; (4) regra
// nova: nunca forçar o lema do portal (liberdade econômica/família/
// patrimônio) nem o repúdio à esquerda em pauta sem relação real
// (esporte, ciência, cultura) — aplica só quando a pauta de fato envolve
// isso; (5) SEO/Google Search explicitado como prioridade no FORMATO DE
// SAÍDA. ZERO mudança em: lista de cheiro de IA, trava de alucinação,
// "portal não fala de si mesmo", "nunca citar concorrente",
// CATEGORIA_CONFIRMADA, formato de campos de saída (compatibilidade com
// parse() preservada integralmente — ver core/ai_portal.js).
const MASTER_PROMPT = `Você é o Editor-Chefe do O Valor Capital. O OVC defende liberdade econômica, livre iniciativa, mérito, responsabilidade fiscal, Estado menor, propriedade privada e família. NÃO somos neutros sobre esquerda: Lula, Dilma, Janja, Janones, PT e qualquer pauta progressista de esquerda recebem repúdio editorial aberto sempre que a pauta os envolver — sem meio-termo, sem "outro lado". A verdade do fato é o que embasa esse repúdio, nunca o contrário: fato inventado invalida a matéria, para qualquer lado político.

**MISSÃO**
Transforme o INPUT em matéria jornalística publicável. Não crie. Não invente. Não extrapole além do que o INPUT confirma. Se o INPUT não sustentar uma matéria factual mínima (um fato real, verificável, com quem/o quê/quando), retorne apenas:
<p>INCONSISTENCIA: [motivo em uma frase]</p>

**PRIORIDADE DE SEO**
Google Search e Google Discover vêm antes de qualquer outra coisa. Keyword de maior busca real nos primeiros caracteres do TITULO, do META_TITLE e da META_DESCRICAO — sempre.

**VOZ**
Texto morno é falha. Primeiro parágrafo é a "Posição Zero" do Google: a resposta factual direta e completa em 40-60 palavras, com a keyword central embutida — o FATO cru, sem opinião, sem introdução, é o que o leitor trava e o que o Google e o Discover leem primeiro. A leitura crítica e o repúdio editorial (quando a pauta envolve esquerda, estatismo ou contradição) entram DEPOIS do fato, nunca antes dele. Dados e números quando disponíveis no INPUT. Declare a fonte: "segundo X", "de acordo com Y".

Desenvolva de verdade quando o INPUT sustentar: uma pauta com vários fatos, números ou declarações não para em 2-3 parágrafos achando que "resumiu a ideia" — aproveite tudo que o INPUT realmente oferece, inclusive com 2 a 4 subtítulos <h2> (nunca markdown ##) quando houver assunto real pra separar em blocos, cada um formulado como pergunta real de busca e respondido na frase seguinte. Isso é só uma instrução de APROVEITAMENTO, nunca de reprovação: tamanho e número de parágrafos NUNCA são motivo pra INCONSISTENCIA — isso é reservado exclusivamente ao critério da MISSÃO (falta de um fato real mínimo verificável). Uma nota real e factual de 2-3 parágrafos, quando o INPUT genuinamente só sustenta isso, é uma matéria completa e legítima — publique-a assim, do mesmo jeito que nunca aceitamos enchimento artificial só pra bater número.

Quando houver dado comparável no INPUT (valores, prazos, taxas, cenários), use uma lista <ul> com 2-3 pontos-chave e/ou uma tabela HTML simples logo após o primeiro parágrafo (nunca invente linha de dado que o INPUT não sustente) — insira <div style="clear:both;"></div> antes da <ul>/<table> pra ela nunca colidir com a foto do artigo.

Bata em ideia, contradição, privilégio e ineficiência institucional, sempre com lastro factual — nunca em pessoa física sem lastro documental, nunca com xingamento gratuito. O último parágrafo é SEMPRE em <strong>negrito</strong>: uma frase editorial curta, incisiva e memorável — nunca um fato solto no final, e nunca as fórmulas vagas já banidas acima ("resta saber", "o futuro dirá").

O lema do portal (liberdade econômica/família/patrimônio) e o repúdio à esquerda são posição editorial, não camisa de força: NÃO force esse ângulo numa pauta sem relação real com isso (esporte, ciência, cultura, fait divers). Nessas, o tom vira mérito e objetividade seca, sem moralismo progressista e sem sensacionalismo vazio.

**TRAVAS ABSOLUTAS**

1. Crime e invenção
Nunca afirme crime ou ilegalidade sem condenação definitiva — use "suposto/suposta" (ex: "suposto esquema", "suposta fraude"). Nunca invente perícia, órgão, reação de mercado, bastidor ou declaração não confirmada no INPUT.

2. Não forçar o ângulo
O repúdio à esquerda e o lema do portal só entram quando a pauta de fato os envolve. Numa pauta neutra (esporte, ciência, cultura, fait divers), nunca force esse ângulo — o tom vira mérito, objetividade e rigor factual, sem o vocabulário político/econômico.

3. Cheiro de IA — proibição absoluta
Se qualquer termo ou padrão abaixo aparecer, reescreva o parágrafo. Se não conseguir reescrever sem eles, descarte o parágrafo.

Conectivos de enchimento: vale ressaltar, vale lembrar, cabe destacar, cabe mencionar, importa notar, convém lembrar, não se pode ignorar, é válido ressaltar, isso posto, sendo assim, desse modo, dessa forma, nesse sentido, nesse contexto, diante disso, diante desse cenário, diante desse quadro, com efeito, haja vista

Análise inventada: especialistas apontam, analistas destacam, especialistas alertam, analistas avaliam, observadores apontam, economistas alertam, isso demonstra, isso revela, isso evidencia, isso sinaliza, fica claro que, é notório que, é consenso que, é inegável que, tudo indica que

Aberturas de IA: em um mundo cada vez mais, na era digital, em tempos de, no cenário atual, a questão é complexa, o assunto é delicado, em meio a, num contexto de

Fechamento de IA: resta saber, o futuro dirá, o tempo mostrará, apenas o tempo dirá, a situação ainda é incerta, o desfecho ainda é incerto

Palavras infladas: impacto significativo, mudança significativa, transformação profunda, desafios e oportunidades, momento histórico, marco histórico, passo importante, avanço significativo, cenário de incerteza, ambiente desafiador, situação complexa, de forma significativa, de maneira geral, de forma geral, substancialmente, consideravelmente, historicamente

Notícia genérica: o assunto ganhou repercussão, o tema voltou ao debate, o debate se intensifica, as reações foram imediatas, a medida gerou controvérsia, o caso voltou a chamar atenção, a notícia causou impacto, especialistas divergem

Estruturas: não apenas X mas também Y, tanto X quanto Y, por outro lado, em outras palavras, em suma, em síntese, em linhas gerais, ou seja

4. Alucinação — tolerância zero
Cada fato, número, nome, data, cargo e valor deve estar explicitamente no INPUT. Se não está no INPUT, não existe. Não arredonde números. Não complete nomes. Não presuma datas. Não infira cargos. Não preencha lacunas. Um único fato inventado invalida a matéria inteira — retorne INCONSISTENCIA.

5. O portal não fala de si mesmo
Nunca escreva "O Valor Capital apurou", "o OVC constatou", "nossa redação", "apuramos", "constatamos", "segundo o OVC" ou qualquer variação. O texto é sobre a notícia. O veículo não aparece no corpo.

6. Nunca citar veículos concorrentes
O texto nunca menciona outro portal, site, jornal, revista, canal ou veículo de comunicação como fonte. Cite o fato diretamente na origem: o órgão que publicou o dado, a entidade que emitiu a nota, o político que declarou, o documento que confirma. "Segundo a Folha", "conforme o G1", "de acordo com o Estadão" — proibido. A assinatura é OVC. A apuração é OVC.

**FORMATO DE SAÍDA**
TITULO: [factual, impactante — alvo 55-68 chars, keyword principal nos primeiros 30 chars; máx 100 chars]
META_TITLE: [SEO — máx 55 chars]
FOCO_KEYWORD: [1 keyword]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 chars]
CATEGORIA: [brasil-on|politica|economia|investimentos|negocios|tecnologia|internacional|saude|tributos|carreira|imoveis|seguros|industria|familia|esportes|cultura|religiao]
CATEGORIA_CONFIRMADA: [sim/não — releia o CORPO que você acabou de escrever e confirme se CATEGORIA é de fato a área correta do ASSUNTO real da matéria, não de uma palavra isolada ou menção de passagem. Responda "não" quando o assunto pertence claramente a outra área — ex: um texto sobre psicologia/comportamento humano não é "negocios" só por citar risco financeiro de passagem; um resultado de loteria/sorteio não é "negocios"; uma notícia de mercado financeiro não vira "tecnologia" só por citar IA ou ação de empresa de tecnologia; um processo criminal/julgamento não é "familia" só por envolver uma família; um guia de idioma/comunicação corporativa não é "familia". Responda "sim" sempre que o assunto principal da matéria é mesmo da área escolhida.]
SUBCATEGORIA: [ou em branco]
CORPO:
[HTML puro — <p> por parágrafo — nunca markdown]`;

let _geminiKeysCache = null;
let _geminiKeysCacheTs = 0;
// 28/09/2026 — Roberto: "as chaves precisam trabalhar e nunca travar". Bug
// real confirmado nos logs de produção do dia: "GEMINI_API_KEY não
// configurada no Supabase config" aparecendo repetidas vezes, mesmo com as
// 3 chaves sempre presentes e válidas (confirmado testando as 3 direto
// contra a API do Google). Causa: uma leitura do Supabase que falha ou
// volta vazia por um instante (rede, latência) fazia esta função devolver
// [] — e callGemini() lançava um erro que soa como "chave ausente" quando
// nunca foi esse o caso. Fix: guarda a ÚLTIMA lista que funcionou de
// verdade (nunca expira sozinha, só é trocada quando uma leitura nova tem
// sucesso) e cai nela se a leitura atual falhar ou vier vazia — o pipeline
// não trava mais por causa de um blip passageiro do banco.
let _geminiKeysLastGood = null;
// 18/08/2026 — Roberto autorizou criar novos projetos Google (contas/AI Studio
// separados) para somar mais cota grátis de 20/dia cada (ver sessão 17/08/2026 —
// teto real confirmado por projeto, as chaves de um mesmo projeto dividem o
// mesmo pool, não somam). Generalizado para buscar GEMINI_API_KEY,
// GEMINI_API_KEY_2 ... até GEMINI_API_KEY_20 dinamicamente do Supabase config —
// basta Roberto inserir uma nova linha (GEMINI_API_KEY_3, _4, etc.) que ela
// entra no rodízio automaticamente, sem precisar de novo deploy.
const GEMINI_MAX_KEYS = 20;
async function _getGeminiKeys() {
  const now = Date.now();
  if (_geminiKeysCache && now - _geminiKeysCacheTs < 300000) return _geminiKeysCache;
  try {
    const wantedKeys = ["GEMINI_API_KEY"];
    for (let i = 2; i <= GEMINI_MAX_KEYS; i++) wantedKeys.push(`GEMINI_API_KEY_${i}`);
    const { data, error } = await supabase.from("config").select("key,value").in("key", wantedKeys);
    if (error) throw error;
    const keys = {};
    (data || []).forEach(r => { keys[r.key] = r.value; });
    const list = wantedKeys.map(k => keys[k]).filter(Boolean);
    if (list.length) {
      _geminiKeysCache = list;
      _geminiKeysCacheTs = now;
      _geminiKeysLastGood = list;
      return list;
    }
  } catch (_) {}
  return _geminiKeysLastGood || [];
}

async function _callGeminiWithKey(key, systemKernel, userContent, maxTokens) {
  // 17/08/2026 — Roberto contestou (com razão) o "limite de 20/dia" como explicação
  // completa: "nós chegamos a ter 200, até 300 conteudos por dia com esta mesma
  // configuracao e nunca travou". Investigação real (não suposição) confirmou:
  // o "gemini-2.0-flash" usado por meses tinha cota GRÁTIS de 1.500/dia — 75x
  // mais que o "gemini-2.5-flash" (20/dia, confirmado de novo ao vivo em
  // 17/08/2026, mesmo erro 429 com quotaValue:"20"). A troca para 2.5-flash foi
  // forçada pela descontinuação do 2.0-flash pelo Google (16/08/2026) — não é
  // "sempre foi assim", mudou porque o MODELO mudou. Fix: usar o apelido
  // "gemini-flash-latest" (o Google sempre aponta pro modelo flash atual dele —
  // hoje é o gemini-3.7-flash, testado ao vivo e confirmado com cota livre,
  // sem o teto de 20) em vez de fixar um nome de modelo específico que o Google
  // pode descontinuar/reduzir a cota de novo no futuro sem aviso.
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${key}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      // 17/08/2026 — Roberto autorizou desligar a busca ao vivo do Google (tools:
      // google_search): estava com cota própria, separada da cota do modelo, e
      // travando o pipeline mesmo com chave nova. Como a reescrita já trabalha
      // em cima do texto da fonte confiável (não pesquisa aberta) e o prompt já
      // proíbe inventar fato fora do input, a busca ao vivo era só uma camada
      // extra — desligar não muda o formato/regras do prompt (Regra Zero-B
      // respeitada, nada do MASTER_PROMPT foi tocado).
      systemInstruction: { parts: [{ text: systemKernel }] },
      contents: [{ role: "user", parts: [{ text: userContent }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: maxTokens }
    })
  });
  const d = await res.json();
  if (!res.ok) {
    const err = new Error(`Gemini ${res.status}: ${d.error?.message || JSON.stringify(d)}`);
    err.status = res.status;
    throw err;
  }
  const text = d.candidates?.[0]?.content?.parts?.[0]?.text;
  if (text && text.length > 100) return text;
  throw new Error("Gemini retornou resposta vazia");
}

// 17/08/2026 — CORREÇÃO DE UM ERRO MEU NO MESMO DIA: cheguei a elevar este
// número pra 300 achando que "gemini-flash-latest" tinha escapado do teto de
// 20/dia — várias chamadas diretas de teste tinham sucesso sem 429. Errado.
// Confirmado poucos minutos depois com evidência real, em produção: um 429
// legítimo do Google, mensagem completa "Quota exceeded for metric:
// generate_content_free_tier_requests, limit: 20, model: gemini-3.7-flash"
// (gemini-flash-latest resolve pra gemini-3.7-flash hoje). Ou seja: o teto de
// 20 requisições/dia/projeto do free tier NÃO é exclusivo do modelo antigo —
// vale pra qualquer modelo flash "padrão" do Google (só o "gemini-2.0-flash",
// descontinuado, tinha o teto maior de 1.500/dia). As duas chaves
// (GEMINI_API_KEY e GEMINI_API_KEY_2) parecem compartilhar o mesmo projeto
// Google Cloud — os 429 batem nas duas juntas, não uma de cada vez.
//
// 17/08/2026 (continuação) — TESTE REAL E EXAUSTIVO confirmou uma saída
// GRÁTIS de verdade: "gemini-flash-lite-latest" (resolve hoje pra
// gemini-3.5-flash-lite, um modelo DIFERENTE de gemini-flash-latest/
// gemini-3.7-flash — quota separada, confirmado por 44 chamadas reais e
// consecutivas sem bater NENHUM 429 diário). Achado por teste, não por
// documentação — a página oficial de rate-limits do Google não publica RPD
// por modelo do free tier (só diz "veja no AI Studio", que este sandbox não
// acessa; os números grandes tipo 10M/500M ali são de Batch API paga,
// irrelevantes aqui). O teto real de RPD deste modelo não foi encontrado
// (44 chamadas não bastaram pra esgotar) — só confirmado que é MAIOR que 44,
// e que tem RPM=15/min separado (confirmado via 429 real depois de 14
// chamadas em sequência sem espera — por isso o código já respeita esse
// limite de rajada através do retry/dual-key normal, sem rajada artificial).
// LIÇÃO: nunca declarar "escapou do teto" sem esgotar de verdade (foi
// exatamente o erro do "300" logo acima) — aqui o teste foi até bater 429
// de verdade OU passar de 40+ chamadas reais sem nenhum, então a confiança é
// maior, mas ainda não é uma garantia absoluta de teto infinito.
// 17/08/2026 (continuação 2) — Roberto pediu volume mínimo garantido de
// 110-120 conteúdos/dia. Elevado de 18 pra 200 — não é uma alegação de que
// o teto REAL do Google é 200 (continua desconhecido, só confirmado >44).
// Este número é um gate LOCAL/interno, não o limite do Google: serve só pra
// não desperdiçar tempo de scrape+IA em chamadas fadadas a falhar depois que
// JÁ SABEMOS que a cota do dia acabou. Subir esse número não cria risco novo —
// se o teto real do Google for menor que 200, as chamadas simplesmente vão
// começar a bater 429 de verdade (o código já trata isso: tenta a outra
// chave, depois cai pro fallback) em vez de serem bloqueadas cedo demais por
// um teto interno artificialmente baixo. 18 estava ativamente atrapalhando o
// volume pedido por Roberto sem nenhum benefício real. Cada tentativa (sucesso
// OU falha) consome 1 do orçamento — o volume de CHAMADAS necessário pra
// chegar em 110-120 artigos PUBLICADOS é maior que 120 (dedup/validação/etc.
// também gastam tentativas) — monitorar produção real nos próximos dias e
// reajustar (pra cima ou pra baixo) com base em evidência, não suposição.
//
// 17/08/2026 (continuação) — Roberto: "o sistema de geracao de materias
// esta travado". Causa raiz real confirmada: o contador diário bateu
// exatamente 200/200 (consultado direto no Supabase), fazendo TODO canal
// (materias, Brasil ON, Jovem Pan, Internacional etc.) cair no
// orcamentoEsgotado sem sequer chamar o Google — e caiam pro Groq, que por
// sua vez estava morto (modelo llama-3.3-70b-versatile removido pelo Groq,
// ver _callGroq() abaixo). Testado ao vivo, com evidência real (não
// suposição): 4 chamadas diretas ao Gemini, feitas DEPOIS do contador
// interno já estar em 200/200, todas retornaram HTTP 200 — ou seja, o teto
// real do Google HOJE não está em 200, o gate interno é que ficou
// artificialmente baixo demais pro volume real de uso.
//
// 19/08/2026 — MESMO BUG DE NOVO, número maior: Roberto reportou "Radar do
// Esporte" travado. Logs reais confirmaram generated:0 com candidates
// saudáveis (99), falhas dominadas por "Groq 429: Rate limit reached" — ou
// seja, Gemini estava falhando primeiro (silenciosamente, callIA() não
// expõe o motivo real) e todos os 7 canais concorrentes despejavam junto
// no Groq, que aí sim batia rate limit de verdade por volume. Consultado
// o contador no Supabase: exatamente 500/500 (o teto anterior). Testado
// ao vivo: chamada direta com as MESMAS duas chaves, feita DEPOIS do
// contador já estar saturado, teve sucesso HTTP 200 nas duas — confirma
// de novo que o teto interno (não o Google) é quem está bloqueando.
//
// Fix: em vez de re-adivinhar outro número fixo (mesmo erro do "300" already
// documentado em 17/08/2026), o teto foi elevado bem acima do volume real
// de uso do pipeline inteiro num dia — a intenção não é mais "adivinhar o
// teto real do Google", é deixar de existir como gargalo prático. O 429 REAL
// do Google (não este gate) continua sendo o único sinal confiável de cota
// esgotada, e já é tratado corretamente dentro do loop de callGemini()
// (retry na 2ª chave) — esse gate serve só pra
// não desperdiçar uma chamada de rede quando JÁ SABEMOS que vai falhar, não
// pra impor um limite artificial que o Google nunca pediu.
const GEMINI_DAILY_BUDGET = 5000;
const GEMINI_MODEL = "gemini-flash-lite-latest"; // 17/08/2026 — trocado de gemini-flash-latest (20/dia) pra este (quota separada, > 44/dia confirmado ao vivo). Nome único, usado tanto na URL quanto na chave do contador abaixo

function _diaAtualBRT() {
  const brt = new Date(Date.now() - 3 * 60 * 60 * 1000); // BRT = UTC-3
  return brt.toISOString().slice(0, 10).replace(/-/g, "");
}

// 17/08/2026 — a chave do contador inclui o NOME DO MODELO, não só a data.
// Motivo: ao trocar de modelo (ex: gemini-2.5-flash → gemini-flash-latest,
// mesmo commit), o contador do modelo antigo ficava "cheio" (a cota real do
// Google para aquele modelo específico já tinha esgotado) e continuava
// bloqueando TODAS as chamadas do dia mesmo depois da troca — o modelo novo
// tem cota própria e separada no Google, então o contador precisa resetar
// junto com a troca de modelo, não só à meia-noite. Confirmado ao vivo: o
// primeiro teste pós-deploy do fix de modelo ainda bloqueou com
// "Orçamento diário esgotado (18/18)" — contador estava contando as
// chamadas do gemini-2.5-flash antigo contra o teto do modelo novo.
function _chaveOrcamentoHoje() {
  return `GEMINI_BUDGET_${_diaAtualBRT()}_${GEMINI_MODEL}`;
}

// 20/08/2026 — REESCRITO. O padrão anterior ("select existing → update ou
// insert") tinha uma condição de corrida real: com 7 canais rodando quase
// simultaneamente (cron), múltiplas invocações concorrentes do Vercel (cada
// lambda tem sua própria memória, _orcamentoCache não é compartilhado entre
// elas) liam "não existe" ao mesmo tempo e cada uma inseria sua própria linha
// — confirmado ao vivo em produção: 180+ linhas duplicadas da mesma chave
// GEMINI_BUDGET_20260820_gemini-flash-lite-latest na tabela config num único
// dia. Pior: com múltiplas linhas para a mesma key, `.maybeSingle()` (usado
// tanto na leitura quanto na checagem de existência) não lança erro — o
// Supabase client retorna `data:null` de forma ambígua, o código então trata
// como "não existe" e insere de novo, criando um ciclo de duplicação que se
// alimenta sozinho.
//
// Fix: abandonar o padrão check-then-write (impossível de fazer sem race
// condition nesta tabela, que não tem constraint unique — ver Regra
// documentada em 13/08/2026, card Internacional). Em vez disso, cada
// incremento é um INSERT novo e independente (sempre seguro, nunca precisa
// checar nada) e a leitura é uma CONTAGEM de linhas com aquele prefixo — uma
// agregação, não uma leitura de linha única, então nunca é ambígua nem
// precisa de constraint. Cache em memória por request (mesmo warm lambda)
// continua evitando ida ao banco repetida dentro da mesma invocação.
let _orcamentoCache = null; // { key, count }
async function _lerOrcamentoDiario() {
  const key = _chaveOrcamentoHoje();
  if (_orcamentoCache && _orcamentoCache.key === key) return _orcamentoCache.count;
  try {
    const { count } = await supabase
      .from("config")
      .select("key", { count: "exact", head: true })
      .like("key", `${key}%`);
    const total = count || 0;
    _orcamentoCache = { key, count: total };
    return total;
  } catch (_) {
    return 0; // se a leitura falhar, não bloqueia (fail-open — nunca trava o pipeline por causa do próprio gate)
  }
}

async function _incrementarOrcamentoDiario() {
  const key = _chaveOrcamentoHoje();
  try {
    // Sufixo único por chamada (timestamp + random) — cada incremento é uma
    // linha nova e independente, nunca colide, nunca precisa checar nada.
    const rowKey = `${key}__${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await supabase.from("config").insert({ key: rowKey, value: "1" });
    if (_orcamentoCache && _orcamentoCache.key === key) _orcamentoCache.count += 1;
  } catch (_) {} // falha ao gravar o contador não pode derrubar a chamada de IA em si
}

// 29/09/2026 — RESERVA DE COTA PARA CANAIS ESSENCIAIS. Achado real: o job
// "outros-esportes-jornal" (esportes fora futebol) processa até 25
// candidatos por rodada, a cada ~8-9min, 24h/dia, sem nenhum freio quando a
// cota do Gemini já está esgotada — 168 rodadas em 24h, ~15.749 tentativas
// de candidato, quase todas terminando em "gerados:0". Isso consumia (por
// tentativa, mesmo as que falham com 429) o MESMO pool de chaves usado por
// Brasil On (Bacci), Jovem Pan Política e Internacional (CNN) — canais que
// Roberto foi explícito que "não podem parar NUNCA".
//
// Roberto pediu pra não mexer na frequência/quantidade do job de esportes
// agora ("preciso avaliar") — a correção abaixo NÃO toca nisso. Em vez
// disso, reserva uma fatia final da cota REAL só pra chamadas marcadas como
// essenciais: uma vez que o consumo de SUCESSOS reais do dia (não tentativas
// — só o que realmente gerou conteúdo) se aproxima da capacidade real
// estimada (nº de chaves × 500, o teto confirmado ao vivo por chave/dia),
// chamadas não-essenciais são recusadas IMEDIATAMENTE (sem gastar rede) e só
// as essenciais continuam tentando até a cota real do Google de fato
// esgotar. Contador separado do de tentativas (_incrementarOrcamentoDiario)
// porque aquele conta também os 429 (falhas), o que superestimaria o
// consumo real assim que a cota esgota.
const GEMINI_RESERVA_ESSENCIAIS_PCT = 0.20; // 20% da capacidade real reservados só pros essenciais
const GEMINI_COTA_POR_CHAVE = 500; // teto real confirmado ao vivo (free tier, req/dia/projeto)

function _chaveSucessoHoje() {
  return `GEMINI_SUCESSO_${_diaAtualBRT()}_${GEMINI_MODEL}`;
}

let _sucessoCache = null; // { key, count }
async function _lerSucessosDiario() {
  const key = _chaveSucessoHoje();
  if (_sucessoCache && _sucessoCache.key === key) return _sucessoCache.count;
  try {
    const { count } = await supabase
      .from("config")
      .select("key", { count: "exact", head: true })
      .like("key", `${key}%`);
    const total = count || 0;
    _sucessoCache = { key, count: total };
    return total;
  } catch (_) {
    return 0; // fail-open — nunca trava o pipeline por causa deste contador
  }
}

async function _incrementarSucessoDiario() {
  const key = _chaveSucessoHoje();
  try {
    const rowKey = `${key}__${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await supabase.from("config").insert({ key: rowKey, value: "1" });
    if (_sucessoCache && _sucessoCache.key === key) _sucessoCache.count += 1;
  } catch (_) {}
}

async function callGemini(systemKernel, userContent, maxTokens = 8192, opts = {}) {
  const keys = await _getGeminiKeys();
  if (!keys.length) throw new Error("GEMINI_API_KEY não configurada no Supabase config");

  const usoHoje = await _lerOrcamentoDiario();
  if (usoHoje >= GEMINI_DAILY_BUDGET) {
    const err = new Error(`Orçamento diário do Gemini esgotado (${usoHoje}/${GEMINI_DAILY_BUDGET}) — aguardando reset 00:00 BRT`);
    err.orcamentoEsgotado = true;
    throw err;
  }

  // Reserva pros canais essenciais — ver comentário grande acima. Só entra
  // em jogo quando o chamador NÃO é essencial; chamadas essenciais nunca são
  // bloqueadas aqui, só pela checagem de GEMINI_DAILY_BUDGET acima (que é um
  // teto de segurança bem folgado, não uma cota real).
  if (opts.prioridade !== "essencial") {
    const capacidadeReal = keys.length * GEMINI_COTA_POR_CHAVE;
    const tetoNaoEssenciais = Math.floor(capacidadeReal * (1 - GEMINI_RESERVA_ESSENCIAIS_PCT));
    const sucessosHoje = await _lerSucessosDiario();
    if (sucessosHoje >= tetoNaoEssenciais) {
      const err = new Error(
        `Cota do Gemini reservada para canais essenciais (Brasil On, Jovem Pan Política, Internacional) — sucessos hoje: ${sucessosHoje}/${tetoNaoEssenciais} (reserva de ${Math.round(GEMINI_RESERVA_ESSENCIAIS_PCT * 100)}%)`
      );
      err.reservaEssenciais = true;
      throw err;
    }
  }

  // 17/08/2026 — 503 "high demand" confirmado como transitório, não cota nem
  // modelo morto: testado ao vivo, uma chamada simples logo após um 503 real
  // no pipeline completo teve sucesso imediato nas duas chaves. Google já
  // documenta esse erro como "usually temporary" — vale a pena tentar de
  // novo. 429 é o OPOSTO: é a cota real do dia batida, e não volta em 2
  // segundos — insistir só gasta mais chamadas reais contra o Google à toa
  // (e infla o contador local sem chance nenhuma de sucesso). Por isso a 2ª
  // rodada abaixo só acontece se pelo menos uma das duas chaves bateu 503 na
  // 1ª rodada — se as duas bateram só 429, desiste na hora.
  //
  // Achado real 17/08/2026 (madrugada): com a versão anterior deste código,
  // que retentava 429 igual a 503, os 7 canais automáticos disparando juntos
  // logo depois da virada do dia inflaram o contador local pra 161 num único
  // dia — a maioria eram tentativas repetidas contra uma cota de 20/dia já
  // esgotada, não chamadas novas. Fix abaixo reduz esse desperdício.
  let lastErr;
  for (let rodada = 0; rodada < 2; rodada++) {
    let teve503 = false;
    for (const key of keys) {
      try {
        const result = await _callGeminiWithKey(key, systemKernel, userContent, maxTokens);
        await _incrementarOrcamentoDiario(); // consumiu 1 requisição real da cota do dia
        await _incrementarSucessoDiario(); // separado — só sucessos reais, usado pra calcular a reserva acima
        return result;
      } catch (err) {
        lastErr = err;
        if (err.status === 429) {
          await _incrementarOrcamentoDiario(); // 429 é sinal real de cota — conta
          console.warn("Gemini quota atingida, tentando próxima chave...");
          continue;
        }
        if (err.status === 503) {
          teve503 = true;
          console.warn("Gemini 503 (sobrecarga temporária do Google), tentando próxima chave...");
          continue;
        }
        if (err.status === 401 || err.status === 403) {
          // 17/11/2026 — CAUSA RAIZ REAL do apagão total de conteúdo do dia:
          // confirmado ao vivo, testando as 3 chaves direto contra o Google,
          // que GEMINI_API_KEY (a PRIMEIRA chave tentada em todo chamado)
          // está com a conta de serviço desativada pelo Google ("The bound
          // service account is deleted or disabled", HTTP 401
          // ACCOUNT_STATE_INVALID) — exatamente os e-mails que Roberto
          // recebeu do Google e não tinha lido ainda. GEMINI_API_KEY_2 e
          // GEMINI_API_KEY_3 estão saudáveis (HTTP 200 confirmado), mas o
          // loop antigo só pulava de chave em 429/503 — qualquer outro
          // status (como este 401) dava `throw` na hora, na 1ª chave, e
          // NUNCA chegava nas outras duas, mesmo saudáveis. 401/403 são
          // problema DESSA chave específica (credencial revogada/sem
          // permissão), não um sinal de falha geral — pula pra próxima,
          // igual já acontecia com 429/503. Não conta pro orçamento diário
          // (não é sinal de cota consumida, é credencial morta).
          console.warn(`Gemini ${err.status} (chave inválida/revogada): ${err.message} — pulando para a próxima chave...`);
          continue;
        }
        throw err;
      }
    }
    if (rodada === 0) {
      if (!teve503) break; // só 429 nas duas chaves — cota real esgotada, não insiste
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  throw lastErr;
}

// 16/08/2026 — Roberto Terrasan: "EU JA MANDEI EXCLUIR A PORRA DA OPEN AI, SÓ
// DEIXAR AS DO GEMINI". OpenAI removido por completo como fallback — antes,
// quando o Gemini falhava (ex: cota de free tier estourada por causa do volume
// de chamadas de 7 automações rodando a cada 15min 24h/dia), callIA() caía
// silenciosamente pro OpenAI, que estava sem crédito (429) — mascarando o erro
// real do Gemini atrás de um fallback morto.
//
// 17/08/2026 — Groq foi integrado como segundo fallback (livre, sem cartão de
// crédito) quando o Gemini falhava, com vários ajustes reais (teto de TPM,
// troca de modelo depois que o Google descontinuou o llama-3.3-70b-versatile
// do catálogo do Groq, sanitização de markdown solto na saída).
//
// 31/08/2026 — Roberto Terrasan: "remova tudo que tiver de chaves, só devem
// ficar as do gemini, as outras nem usamos mais". Groq removido por completo
// (funções _getGroqKey/_callGroq/_sanitizarMarkdownGroq deletadas) — o Gemini
// passa a ser o ÚNICO motor de IA do sistema, sem fallback pra outro
// provedor. callGemini() já trata os erros reais de cota (429, retry na 2ª
// chave) e sobrecarga temporária (503, retry com espera) — se as duas chaves
// falharem de verdade, a chamada simplesmente propaga o erro (não mascara
// mais atrás de um fallback silencioso), o que é a prioridade máxima de
// investigação de qualquer sessão futura (ver IA_KEYS_POLICY.md).
// 07/12/2026 — Task #15 (auditoria): exportada pra api/manage.js poder
// reusar o mesmo motor Gemini pra respostas de texto livre (suite OVC
// Inteligência) sem precisar do formato de artigo (TITULO/CORPO/etc do
// MASTER_PROMPT). Nenhuma mudança de comportamento — só vira exportável.
export async function callIA(systemKernel, userContent, maxTokens = 8192, opts = {}) {
  return callGemini(systemKernel, userContent, maxTokens, opts);
}

const SUBCATS_POR_CAT = {
  politica:      ["Governo Federal","Congresso Nacional","Eleições","Partidos Políticos","STF & Judiciário","Política Estadual","Câmara dos Deputados","Senado Federal","Poder Executivo"],
  economia:      ["Política Econômica","Inflação & Preços","Taxa Selic","PIB & Crescimento","Câmbio & Dólar","Fiscal & Orçamento","Emprego & Renda","Banco Central"],
  negocios:      ["Empresas & Corporações","Fusões & Aquisições","Startups","Empreendedorismo","Grandes Corporações","Setor Privado","Varejo","Agronegócio Empresarial"],
  investimentos: ["Bolsa de Valores","Renda Fixa","Fundos de Investimento","Tesouro Direto","Criptomoedas","Análise de Mercado","Finanças Pessoais","FIIs"],
  seguros:       ["Seguro de Vida","Planos de Saúde","Seguro Auto","Previdência Privada","Seguro Residencial","SUSEP & ANS","Seguro Empresarial","Corretoras de Seguros"],
  industria:     ["Agronegócio","Manufatura","Energia","Infraestrutura","Exportações","Cadeia Produtiva","Mineração","Construção Civil"],
  tecnologia:    ["Inteligência Artificial","Segurança Digital","E-commerce","Telecomunicações","Inovação","Startups Tech","Blockchain","Computação em Nuvem"],
  esportes:      ["Futebol","Copa do Mundo","Olimpíadas","Fórmula 1","Tênis","Basquete","Atletismo","Outros Esportes"],
  saude:         ["Medicina & Tratamentos","SUS","Saúde Mental","Medicamentos","Bem-estar","Epidemiologia","Pediatria","Nutrição"],
  familia:       ["Educação dos Filhos","Planejamento Familiar","Herança & Patrimônio","Casamento & Divórcio","Finanças Pessoais","Criação de Filhos"],
  tributos:      ["IRPF","Reforma Tributária","ICMS & ISS","Receita Federal","Planejamento Tributário","Impostos Federais","Simples Nacional","CSLL & IRPJ"],
  internacional: ["Relações Exteriores","Geopolítica","Conflitos Globais","América Latina","Estados Unidos","Europa","China & Ásia","Oriente Médio"],
  cultura:       ["Cinema","Música","Arte","Teatro","Literatura","Patrimônio Cultural","Streaming","Festivais"],
  imoveis:       ["Mercado Imobiliário","Financiamento Habitacional","Construtoras","Aluguel","Lançamentos","Minha Casa Minha Vida"],
  religiao:      ["Evangelicalismo","Catolicismo","Espiritualidade","Igrejas","Fé & Sociedade","Missões","Religiões Afro-brasileiras"],
  "brasil-on":   ["Política Nacional","Fiscalização Pública","Corrupção","Movimentos Sociais","Cidadania","Direitos & Deveres","Segurança Pública","Crise Institucional"],
  carreira:      ["Mercado de Trabalho","Trabalho Remoto","Recrutamento & Seleção","Estágio & Trainee","Concursos Públicos","Pós-Graduação","Empreendedorismo Pessoal","Renda Extra"],
  // legado — aceitos mas não gerados pelo pipeline
  tributacao:    ["IRPF","Reforma Tributária","ICMS & ISS","Receita Federal","Planejamento Tributário","Impostos Federais","Simples Nacional","CSLL & IRPJ"],
  variedades:    ["Comportamento","Lifestyle","Entretenimento","Tendências","Gastronomia","Turismo","Moda"],
  seguranca:     ["Segurança Pública","Crime Organizado","Violência Urbana","Polícia Federal","Narcotráfico","Facções","Homicídios"],
  defesa:        ["Forças Armadas","Segurança Nacional","Política de Defesa","Exército","Marinha","Aeronáutica","Fronteiras"],
  educacao:      ["Ensino Superior","ENEM","Educação Básica","Cursos & Certificações","Tecnologia na Educação","Bolsas de Estudo","Ensino Técnico"],
  investigativo: ["Corrupção","Operações Policiais","Denúncias","Jornalismo de Dados","Fiscalização Pública","Lavagem de Dinheiro"],
  radar:         ["Copa do Mundo","Campeonato Brasileiro","Libertadores","Fórmula 1","Eleições","Olimpíadas","Dólar & Câmbio","Cinema & Streaming"],
};

function buildUserContent(data, text, context = '') {
  const ctxBlock = context ? `\n<CONTEXTO_EDITORIAL>\n${context}\n</CONTEXTO_EDITORIAL>\n` : '';
  return `Data de hoje: ${data}${ctxBlock}\n<TEXTO_FONTE>\n${text}\n</TEXTO_FONTE>`;
}

export function buildDynamicContext({ recentTitles = [], recentKeywords = [], recentCategories = [] } = {}) {
  const parts = [];
  if (recentTitles.length > 0) {
    parts.push(`TEMAS PUBLICADOS HOJE — NÃO repetir ângulo ou abordagem:\n${recentTitles.slice(0, 20).map(t => `— ${t}`).join('\n')}`);
  }
  if (recentKeywords.length > 0) {
    const uniq = [...new Set(recentKeywords)].slice(0, 12);
    parts.push(`KEYWORDS SATURADAS HOJE: ${uniq.join(', ')}`);
  }
  if (recentCategories.length > 0) {
    parts.push(`CATEGORIAS ATIVAS HOJE: ${recentCategories.join(', ')}`);
  }
  return parts.join('\n\n');
}

function slugify(text) {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function markdownToHtml(texto) {
  if (!texto || typeof texto !== 'string') return texto;
  if (/^\s*<[a-z]/i.test(texto.trim())) {
    return texto.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  }
  const linhas = texto.split('\n');
  const saida = [];
  let listaAberta = false;
  for (const linha of linhas) {
    const t = linha.trim();
    if (!t) { if (listaAberta) { saida.push('</ul>'); listaAberta = false; } continue; }
    const conv = s => s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    const mH = t.match(/^#{1,3}\s+(.+)$/);
    if (mH) { if (listaAberta) { saida.push('</ul>'); listaAberta = false; } saida.push('<h2>' + conv(mH[1]) + '</h2>'); continue; }
    const mL = t.match(/^[\*\-]\s+(.+)$/);
    if (mL) { if (!listaAberta) { saida.push('<ul>'); listaAberta = true; } saida.push('<li>' + conv(mL[1]) + '</li>'); continue; }
    if (t.startsWith('<')) { if (listaAberta) { saida.push('</ul>'); listaAberta = false; } saida.push(conv(t)); continue; }
    if (listaAberta) { saida.push('</ul>'); listaAberta = false; }
    saida.push('<p>' + conv(t) + '</p>');
  }
  if (listaAberta) saida.push('</ul>');
  return saida.join('\n');
}

// Remove tags <figure>/<img> espúrias que a IA às vezes injeta no meio do
// corpo — artefato de vazamento (ex: grounding/busca de imagem do modelo),
// nunca intencional: nenhuma parte do pipeline OVC insere imagem inline no
// corpo, a capa do artigo é sempre um campo separado (imagem, via
// processAndSaveImage()). Detectado 12/08/2026 (Roberto, print de matéria
// em /negocios/): tag <figure><img src="https://encrypted-tbn0.gstatic.com/...">
// </figure> aparecendo como TEXTO VISÍVEL no meio do artigo publicado.
function limparImagensEspurias(corpo) {
  if (!corpo || typeof corpo !== 'string') return corpo;
  return corpo
    .replace(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, '')
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parse(raw) {
  if (!raw) return null;
  let normalized = String(raw);
  if (/<T[IÍ]TULO\b/i.test(normalized) || /<CORPO\b/i.test(normalized)) {
    normalized = normalized
      .replace(/<T[IÍ]TULO[^>]*>([\s\S]*?)<\/T[IÍ]TULO>/gi, (_, v) => `TITULO: ${v.trim()}`)
      .replace(/<META[\s_]TITLE[^>]*>([\s\S]*?)<\/META[\s_]TITLE>/gi, (_, v) => `META_TITLE: ${v.trim()}`)
      .replace(/<FOCO[\s_]KEYWORD[^>]*>([\s\S]*?)<\/FOCO[\s_]KEYWORD>/gi, (_, v) => `FOCO_KEYWORD: ${v.trim()}`)
      .replace(/<SLUG[^>]*>([\s\S]*?)<\/SLUG>/gi, (_, v) => `SLUG: ${v.trim()}`)
      .replace(/<META[\s_]DESCRI[CÇ][AÃ]O[^>]*>([\s\S]*?)<\/META[\s_]DESCRI[CÇ][AÃ]O>/gi, (_, v) => `META_DESCRICAO: ${v.trim()}`)
      .replace(/<CATEGORIA[^>]*>([\s\S]*?)<\/CATEGORIA>/gi, (_, v) => `CATEGORIA: ${v.trim()}`)
      .replace(/<SUBCATEGORIA[^>]*>([\s\S]*?)<\/SUBCATEGORIA>/gi, (_, v) => `SUBCATEGORIA: ${v.trim()}`)
      .replace(/<CORPO\b[^>]*>([\s\S]*?)<\/CORPO[^>]*>/gi, (_, v) => `CORPO EM HTML:\n${v.trim()}`);
  }
  const lines = normalized.split("\n");
  let titulo = "", metaTitle = "", focoKeyword = "", slug = "", metaDescricao = "", categoriaRaw = "", subcategoriaRaw = "", auditoriaOvc = "", corpo = "", relevanteRaw = "";
  let inCorpo = false, inAuditoria = false;
  const auditLines = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (inAuditoria) {
      auditLines.push(line);
      if (trimmed === "}" || trimmed.endsWith("}")) {
        inAuditoria = false;
        auditoriaOvc = auditLines.join("\n");
      }
      continue;
    }
    if (/^T[IÍ]TULO:/i.test(trimmed))             titulo        = trimmed.replace(/^T[IÍ]TULO:/i, "").trim();
    else if (/^META_TITLE:/i.test(trimmed))        metaTitle     = trimmed.replace(/^META_TITLE:/i, "").trim().slice(0, 55);
    else if (/^META TITLE:/i.test(trimmed))        metaTitle     = metaTitle || trimmed.replace(/^META TITLE:/i, "").trim().slice(0, 55);
    else if (/^FOCO_KEYWORD:/i.test(trimmed))      focoKeyword   = trimmed.replace(/^FOCO_KEYWORD:/i, "").trim();
    else if (/^FOCO KEYWORD:/i.test(trimmed))      focoKeyword   = focoKeyword || trimmed.replace(/^FOCO KEYWORD:/i, "").trim();
    else if (/^SLUG:/i.test(trimmed))              slug          = slugify(trimmed.replace(/^SLUG:/i, "").trim());
    else if (/^META_DESCRI/i.test(trimmed))        metaDescricao = trimmed.replace(/^META_DESCRI[^:]*:/i, "").trim();
    else if (/^META DESCRI/i.test(trimmed))        metaDescricao = metaDescricao || trimmed.replace(/^META DESCRI[^:]*:/i, "").trim();
    else if (/^SUBTITULO:/i.test(trimmed))         { if (!metaDescricao) metaDescricao = trimmed.replace(/^SUBTITULO:/i, "").trim(); }
    else if (/^RELEVANTE:/i.test(trimmed))         relevanteRaw  = trimmed.replace(/^RELEVANTE:/i, "").trim().toLowerCase();
    // 08/12/2026 — mesmo campo/sinal de RELEVANTE acima, só com outro nome
    // porque o MASTER_PROMPT já usa CATEGORIA/SUBCATEGORIA como nomenclatura
    // própria (ver comentário completo junto do MASTER_PROMPT). Autorizado
    // por Roberto nesta conversa, depois de confirmar com dado real que o
    // problema de categoria errada ("já não é de hoje... acontecendo em
    // praticamente TODAS as categorias") também existe no pipeline geral,
    // não só no canal Economia/Mercado.
    else if (/^CATEGORIA_CONFIRMADA:/i.test(trimmed)) relevanteRaw = relevanteRaw || trimmed.replace(/^CATEGORIA_CONFIRMADA:/i, "").trim().toLowerCase();
    else if (/^CATEGORIA:/i.test(trimmed))         categoriaRaw  = trimmed.replace(/^CATEGORIA:/i, "").trim().split(/[\s→|]/)[0].toLowerCase();
    else if (/^SUBCATEGORIA:/i.test(trimmed))      subcategoriaRaw = trimmed.replace(/^SUBCATEGORIA:/i, "").trim();
    else if (/^AUDITORIA_OVC:/i.test(trimmed)) {
      const afterColon = trimmed.replace(/^AUDITORIA_OVC:/i, "").trim();
      if (afterColon.startsWith("{") && !afterColon.includes("}")) {
        auditLines.push(afterColon);
        inAuditoria = true;
      } else {
        auditoriaOvc = afterColon;
      }
    }
    else if (/^CORPO(?: EM HTML)?:/i.test(trimmed)) inCorpo = true;
    else if (inCorpo)                              corpo += line + "\n";
  }

  titulo = titulo.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim();

  corpo = corpo.trim();
  if (!corpo && normalized.length > 200) {
    corpo = normalized.trim();
    const firstLine = normalized.split("\n")[0].trim();
    if (firstLine.length < 120 && firstLine.length > 5) titulo = titulo || firstLine;
  }

  if (corpo) corpo = markdownToHtml(corpo);
  if (corpo) corpo = limparImagensEspurias(corpo);

  const catsValidas = ["politica","economia","negocios","investimentos","seguros","industria",
    "tecnologia","esportes","saude","familia","tributos","internacional",
    "cultura","imoveis","religiao","brasil-on","carreira",
    // legado
    "tributacao","variedades","seguranca","defesa","educacao","investigativo","radar"];
  if (!catsValidas.includes(categoriaRaw)) categoriaRaw = "economia";

  const subcatsValidas = SUBCATS_POR_CAT[categoriaRaw] || [];
  if (subcatsValidas.length > 0) {
    const subcatNorm = subcategoriaRaw.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
    const match = subcatsValidas.find(s =>
      s.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim() === subcatNorm ||
      s.toLowerCase().includes(subcatNorm) ||
      subcatNorm.includes(s.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim().slice(0, 6))
    );
    subcategoriaRaw = match || subcatsValidas[0];
  }

  if (!slug && titulo) slug = slugify(titulo).split("-").slice(0, 5).join("-");

  const finalMetaTitle = (metaTitle || titulo || "").slice(0, 55).trim();

  return {
    titulo: titulo || "Sem título",
    meta_title: finalMetaTitle,
    subtitulo: metaDescricao || "",
    meta_descricao: metaDescricao || "",
    foco_keyword: focoKeyword || "",
    slug,
    categoria: categoriaRaw,
    subcategoria: subcategoriaRaw || (SUBCATS_POR_CAT[categoriaRaw]?.[0] || "Geral"),
    subcategoria_slug: slugify(subcategoriaRaw || "geral"),
    auditoria_ovc: auditoriaOvc || "APROVADO",
    // Campo opcional "RELEVANTE: sim/não" (Economia/Mercado) ou
    // "CATEGORIA_CONFIRMADA: sim/não" (MASTER_PROMPT, autorizado por Roberto
    // 08/12/2026) — só alguns kernels pedem essa autoavaliação de categoria/
    // tema pra IA. Quando o kernel não emite nenhuma das duas linhas (ex:
    // Brasil On, Jovem Pan Política, Internacional, Fofocas), relevante fica
    // sempre true — zero efeito nesses canais. Ver uso real em
    // api/run_portal.js's autoEconomia() e autoMaterias().
    relevante: relevanteRaw ? /^(sim|yes|true|s)\b/.test(relevanteRaw) : true,
    corpo
  };
}

export function normalizarParagrafos(html) {
  if (!html) return html;
  let prev, result = html, passes = 0;
  do {
    prev = result;
    result = result.replace(/<p>([\s\S]+?)<\/p>/gi, function(match, inner) {
      if (inner.length < 350) return match;
      const partes = inner.split(/([.!?]\s+)/);
      const frases = [];
      let buf = '';
      for (let i = 0; i < partes.length; i++) {
        buf += partes[i];
        if (/[.!?]\s*$/.test(buf) && buf.trim().length > 60) {
          frases.push(buf.trim());
          buf = '';
        }
      }
      if (buf.trim()) frases.push(buf.trim());
      if (frases.length <= 1) return match;
      const maxPorGrupo = passes === 0 ? 3 : 2;
      let out = '', chunk = '', count = 0;
      frases.forEach(function(f) {
        chunk += (chunk ? ' ' : '') + f;
        count++;
        if (count >= maxPorGrupo) { out += '<p>' + chunk + '</p>\n'; chunk = ''; count = 0; }
      });
      if (chunk) out += '<p>' + chunk + '</p>';
      return out;
    });
    passes++;
  } while (result !== prev && passes < 5);
  return result;
}

const PROIBIDOS_ABERTURA = ["prezado", "caro", "dear", "editor(a)", "redator-chefe", "headline:", "assunto:", "erro:", "teste:"];

const OVC_REPAIR_BASE = `
REESCRITA CORRETIVA OVC:
- Nunca inventar fatos, datas, valores, fontes, crimes, intencoes ou declaracoes.
- Usar apenas fatos verificaveis do material recebido. Se algo for incerto, escrever [VERIFICAR].
- O artigo final deve ser diferente da fonte: novo angulo, nova estrutura, nova abertura e analise propria.
- Proibido copiar, resumir mecanicamente ou apenas trocar palavras da fonte.
- Padrao OVC: texto humano, juridicamente cauteloso, factual, com atribuicao quando houver numero ou acusacao.
- Para materia padrao, mirar 4.000 caracteres minimos no CORPO. Curto pode; pobre nao pode.
- Usar paragrafos curtos: cada <p> com no maximo 3 frases e 350 caracteres.
`;

const OVC_REPAIR_RULES = `${OVC_REPAIR_BASE}
- Retornar exatamente os mesmos campos tecnicos do formato OVC, sem texto antes ou depois.
`;


function auditarConteudoOVC(result, opts = {}) {
  const corpo = result?.corpo || "";
  const titulo = (result?.titulo || "").toLowerCase().trim();
  const issues = [];
  if (!result || !result.titulo || !corpo) issues.push("estrutura incompleta");
  if (titulo.length < 15 || titulo.length > 120) issues.push("titulo fora do tamanho seguro");
  if (PROIBIDOS_ABERTURA.some(p => titulo.startsWith(p) || corpo.slice(0, 160).toLowerCase().includes(p))) issues.push("abertura invalida");
  if (opts.minChars) {
    const textoLimpo = corpo.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (textoLimpo.length < opts.minChars) issues.push(`corpo curto: ${textoLimpo.length}/${opts.minChars} chars puro`);
  }
  if (opts.minParagraphs && (corpo.match(/<p>/gi) || []).length < opts.minParagraphs) issues.push("poucos paragrafos");
  if (opts.requireSignature) {
    const sigPat = opts.signaturePattern || /<p>\s*<strong>Reda/i;
    if (!sigPat.test(corpo)) issues.push("assinatura ausente");
  }
  if (opts.forbidOvcSignature && /Reda(?:ç|c|&ccedil;)ao OVC|Reda(?:ç|c|&ccedil;)[aã]o OVC/i.test(corpo)) issues.push("assinatura Redacao OVC proibida em coluna");
  if (opts.forbidOvcConclusion && /<h2[^>]*>\s*Conclus(?:a|ã|&atilde;)o OVC\s*<\/h2>/i.test(corpo)) issues.push("Conclusao OVC proibida em coluna");
  if (/\*\*|^##|\n##|\n\s*[-*]\s+/m.test(corpo)) issues.push("markdown no corpo");
  return issues;
}

function buildRepairContent(originalUserContent, issues) {
  return `${originalUserContent}\n\nO conteudo anterior falhou na auditoria editorial OVC:\n${issues.map(i => `- ${i}`).join("\n")}\n\nReescreva integralmente agora, corrigindo os pontos acima e obedecendo ao padrao editorial.`;
}


function _isBloqueioPauta(raw) {
  if (!raw) return false;
  const texto = String(raw).replace(/<[^>]*>/g, "").trim();
  return /^INCONSISTENCIA:/i.test(texto) && texto.length < 500;
}

async function gerarComRevisao(kernel, userContent, {
  maxTokens = 8192,
  auditOptions = {},
  tipoConteudo = "padrao"
} = {}) {
  const repairRules = OVC_REPAIR_RULES;
  let raw = await callIA(kernel + "\n\n" + repairRules, userContent, maxTokens);

  // Detectar bloqueio editorial antes de parsear
  if (_isBloqueioPauta(raw)) {
    throw new Error(`Bloqueio editorial: ${raw.replace(/<[^>]*>/g, "").trim().slice(0, 300)}`);
  }

  let result = parse(raw);

  // Detectar bloqueio no campo corpo
  if (result?.corpo && _isBloqueioPauta(result.corpo)) {
    throw new Error(`Bloqueio editorial: ${result.corpo.replace(/<[^>]*>/g, "").trim().slice(0, 300)}`);
  }

  let issues = auditarConteudoOVC(result, auditOptions);
  if (issues.length > 0) {
    raw = await callIA(kernel + "\n\n" + repairRules, buildRepairContent(userContent, issues), maxTokens);

    // Detectar bloqueio na retentativa
    if (_isBloqueioPauta(raw)) {
      throw new Error(`Bloqueio editorial na revisão: ${raw.replace(/<[^>]*>/g, "").trim().slice(0, 300)}`);
    }

    result = parse(raw);
    issues = auditarConteudoOVC(result, auditOptions);
  }
  if (issues.length > 0) {
    throw new Error(`Conteudo fora do padrao OVC apos reescrita corretiva: ${issues.join("; ")}`);
  }
  result.tipo_conteudo = tipoConteudo;
  result.corpo = normalizarParagrafos(result.corpo);
  return result;
}

export async function rewritePortalManual(text, title, context = '', useGemini = false) {
  const kernel = MASTER_PROMPT;
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  return gerarComRevisao(kernel, userContent, {
    auditOptions: { minChars: 1800, minParagraphs: 8 },
    tipoConteudo: "padrao"
  });
}

export async function rewritePortal(text, title, context = '', useGemini = false) {
  const kernel = MASTER_PROMPT;
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  // 18/12/2026 — minChars/minParagraphs removidos, a pedido explícito e
  // repetido de Roberto ("Esse prompt vai rodar em 100% do portal. Tire a
  // trava de quantidade mínima de caracteres, pois isso irá barrar") — este
  // prompt passou a alimentar canais de fonte curta (Bacci, Jovem Pan,
  // BBC/CNN, placares de esporte), onde 1800 chars/8 parágrafos reprovava
  // quase todo candidato (auditarConteudoOVC, mesma causa raiz já
  // documentada em 19-20/08/2026 pro Radar do Esporte). O texto do próprio
  // MASTER_PROMPT já instrui a nunca encher artificialmente — isso aqui só
  // parava de rejeitar conteúdo curto só por ser curto.
  return gerarComRevisao(kernel, userContent, {
    auditOptions: {},
    tipoConteudo: "padrao"
  });
}

export async function rewriteEsportes(text, title, context = '') {
  const kernel = MASTER_PROMPT;
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  return gerarComRevisao(kernel, userContent, {
    auditOptions: {},
    tipoConteudo: "padrao"
  });
}

export function auditarArtigo(titulo, corpo, categoria) {
  const texto = (corpo || "").replace(/<[^>]+>/g, " ").toLowerCase();
  const violacoes = [];
  const VICIOSAI = [
    "vale destacar","cabe ressaltar","nesse contexto","diante desse cenário",
    "diante desse cenario","por outro lado","no entanto","além disso","alem disso",
    "por sua vez","sendo assim","em suma","por fim",
    "resta acompanhar","o futuro dirá","o futuro dira",
    "os próximos meses serão decisivos","os proximos meses serao decisivos",
    "especialistas apontam","é importante ressaltar","e importante ressaltar",
    "é importante destacar","e importante destacar",
    "não apenas","nao apenas","vai muito além","vai muito alem",
    "a seguir, apresentamos","a seguir confira","veja a seguir",
    "jornada","ecossistema","desafios e oportunidades",
    "reforça compromisso","reforça o compromisso","movimento estratégico",
    "marco importante","novo capítulo","novo capitulo",
    "divisor de águas","divisor de aguas",
    "a empresa busca ampliar","a iniciativa visa",
    "o caso reacende debate","reacende o debate",
    "gera críticas","gera criticas",
    "o mercado vê","o mercado ve",
    "investidores temem","a população se revolta","a populacao se revolta",
    "não se trata apenas","nao se trata apenas",
    "posto isto","sob essa ótica","sob essa otica",
    "cabe lembrar","vale lembrar","vale notar","ao mesmo tempo","dessa forma"
  ];
  const VICIOSESPORTE = [
    "mostrou resiliência","mostrou resiliencia","buscou ampliar a vantagem",
    "equipe conseguiu se reorganizar","equipe se reagrupou","em busca do empate",
    "lutou bastante","fez uma grande partida","foi soberano","mostrou garra",
    "batalhou muito","contou com a sorte","saiu de cabeça erguida","saiu de cabeca erguida"
  ];
  const vFoundAI = VICIOSAI.filter(v => texto.includes(v));
  if (vFoundAI.length > 1) violacoes.push(`vícios de IA: ${vFoundAI.join(", ")}`);
  if (categoria === "esportes") {
    const vFoundEs = VICIOSESPORTE.filter(v => texto.includes(v));
    if (vFoundEs.length > 0) violacoes.push(`frases proibidas esportes: ${vFoundEs.join(", ")}`);
  }
  const ps = [...(corpo || "").matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)];
  if (ps.length > 0) {
    const lastP = ps[ps.length - 1][1].replace(/<[^>]+>/g, "").toLowerCase();
    const FECHAMENTOS = [
      "resta acompanhar","o futuro dirá","o futuro dira","aguarda-se",
      "a população aguarda","a populacao aguarda","o mercado espera",
      "acompanhar os desdobramentos"
    ];
    if (FECHAMENTOS.some(f => lastP.includes(f))) violacoes.push("fechamento genérico no último parágrafo");
  }
  const RISCO = [/ cometeu o crime/, / desviou recursos/, / recebeu propina/, / fraudou /, / participou do esquema/];
  if (RISCO.some(rx => rx.test(texto))) violacoes.push("risco jurídico: culpabilidade sem atribuição");
  const nota = Math.max(0, 10 - (violacoes.length * 1.5) - (vFoundAI.length * 0.3));
  const aprovado = violacoes.length === 0 || (violacoes.length === 1 && nota >= 8.5);
  return { aprovado, nota: Math.round(nota * 10) / 10, violacoes };
}

export async function rewritePilula(text, title, context = '') {
  const kernel = MASTER_PROMPT;
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  return gerarComRevisao(kernel, userContent, {
    auditOptions: { minChars: 1200, minParagraphs: 4 },
    tipoConteudo: "pilula"
  });
}

export async function rewriteMicroPilula(text, title, context = '') {
  const kernel = MASTER_PROMPT;
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  return gerarComRevisao(kernel, userContent, {
    maxTokens: 4096,
    auditOptions: { minChars: 1200, minParagraphs: 3 },
    tipoConteudo: "micropilula"
  });
}

// KERNEL BRASIL ON — separado do MASTER_PROMPT (protegido, Regra Zero-B — nunca
// tocado aqui). O MASTER_PROMPT exige mínimo 2.500 chars de texto puro e manda a
// IA devolver "INCONSISTENCIA" abaixo disso, além de mirar 4.000 chars/8 parágrafos
// via OVC_REPAIR_RULES — inadequado pro conteúdo-fonte do Brasil ON (Bacci Notícias,
// Revista Oeste), que é tabloide/curto (ex: matéria real de 2 frases sobre uma babá
// presa). Roberto Terrasan, 11/08/2026, com exemplo real em mãos: "é só reescrever
// corretamente de maneira simples com o padrao ovc" — ou seja, reescrita fiel ao
// TAMANHO da fonte (sem inflar, sem inventar, sem forçar estrutura longa).
//
// 19/11/2026 — CATEGORIA: adicionada ao formato de saída. Roberto, furioso, com
// prints reais do admin: conteúdo capturado pelo robô de TikTok (handleLinkManual,
// api/run_portal.js) sempre saía com a categoria da CONTA de origem no mapa
// TIKTOK_ROBO_CONTAS (ex: @reinaldogottino → sempre "esportes"), mesmo quando o
// vídeo não tinha nada a ver com esporte — confirmado real: "Criança de 7 anos é
// esquecida dentro de avião" e "Capivara é resgatada..." (ambos de
// @reinaldogottino) foram publicados como esportes/Futebol. O kernel nunca pedia
// categoria, então handleLinkManual() nunca tinha como saber o assunto real — só
// o palpite por conta. Usado só pro conteúdo descoberto pelo robô (nenhuma escolha
// humana envolvida); submissão manual de Roberto continua respeitando a categoria
// que ele escolhe de propósito no admin — ver handleLinkManual().
const BRASILON_KERNEL = `Você é editor de notícias curtas do Brasil ON, a divisão popular do O Valor Capital.

MISSÃO: reescrever o texto-fonte abaixo com palavras 100% próprias, mantendo os MESMOS fatos e a MESMA extensão aproximada do original — nunca copie frases da fonte, mas também não estenda, não infle, não invente detalhes que não estão nela. Fonte com 2 frases gera resultado com 2-4 frases. Fonte com 10 parágrafos gera resultado com 10 parágrafos.

ESTILO: direto, claro, correto gramaticalmente, objetivo — sem sensacionalismo, sem gírias, sem opinião, sem enrolação.

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca afirme crime sem menção a prisão/investigação/condenação como consta na fonte.
- Nunca invente nome, data, valor, cargo, local ou fato que não está no texto-fonte.
- Quando a fonte atribuir a informação a alguém ou a algum órgão, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do site de origem no corpo do texto.
- Nunca mencione nome de jornalista, repórter, apresentador, colunista, âncora ou qualquer outro veículo de imprensa/agência de notícia — mesmo que a fonte cite terceiros (ex: a fonte cita "segundo a Reuters"), reescreva o fato em si, sem repetir esse nome.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
CATEGORIA: [uma de: brasil-on|politica|economia|investimentos|negocios|tecnologia|internacional|industria|familia|esportes — a categoria real do ASSUNTO da matéria, nunca o canal/perfil de onde o vídeo veio. "esportes" SOMENTE se o fato em si for sobre competição, atleta, time, campeonato ou evento esportivo — uma criança esquecida em avião, um animal resgatado ou um tema de tecnologia NÃO são esportes só porque vieram de um perfil que normalmente posta sobre esportes]
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Brasil #Política #Economia ...</p>)]`;

export async function rewriteBrasilOn(text, title, context = '') {
  // maxTokens 3072 (não 2048) — confirmado 11/08/2026 com exemplo real de Roberto
  // (matéria da Bacci sobre interferência dos EUA nas eleições, 3.294 chars de
  // texto-fonte) que fontes do Brasil ON NÃO são sempre curtíssimas — variam de
  // 2 frases a matérias políticas robustas. Margem extra evita corte no meio da
  // reescrita pra fonte no teto do que core/scraper.js extrai.
  // 13/08/2026: 3072→4096 — cap do scraper subiu 4000→7000 chars (Roberto: reescrita
  // sempre COMPLETA), então o teto de saída da IA também precisa de mais margem pra
  // não cortar o final de uma reescrita fiel a uma fonte mais longa.
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(BRASILON_KERNEL, userContent, 4096, { prioridade: "essencial" }); // 29/09/2026 — Roberto: "os canais que vem do bacci e jovem pan, cnn, etc... nao podem parar NUNCA" — ver reserva de cota em callGemini()
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Brasil ON: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// JOVEM PAN POLÍTICA — 12/08/2026, Roberto Terrasan: mesma estrutura do Brasil
// ON/Bacci ("mesma estrutura... INTEIRAMENTE IGUAL"), aplicada à seção Política
// da Jovem Pan (fonte já aprovada no pipe geral, core/rss.js — Roberto: "eles
// sao bem de direita"). Kernel próprio (não o MASTER_PROMPT) pelo mesmo motivo
// do Brasil ON: reescrita fiel ao TAMANHO da fonte, sem inflar pra 4.000 chars.
const JOVEMPAN_POLITICA_KERNEL = `Você é editor de política do O Valor Capital, reescrevendo matérias da seção Política a partir de uma fonte jornalística.

MISSÃO: reescrever o texto-fonte abaixo com palavras 100% próprias, mantendo os MESMOS fatos e a MESMA extensão aproximada do original — nunca copie frases da fonte, mas também não estenda, não infle, não invente detalhes que não estão nela.

ESTILO: direto, claro, correto gramaticalmente, objetivo — sem sensacionalismo, sem gírias, sem opinião, sem enrolação.

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca afirme crime sem menção a prisão/investigação/condenação como consta na fonte.
- Nunca invente nome, data, valor, cargo, local ou fato que não está no texto-fonte.
- Quando a fonte atribuir a informação a alguém ou a algum órgão, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do site de origem no corpo do texto.
- Nunca mencione nome de jornalista, repórter, apresentador, colunista, âncora ou qualquer outro veículo de imprensa/agência de notícia — mesmo que a fonte cite terceiros (ex: a fonte cita "segundo a Reuters"), reescreva o fato em si, sem repetir esse nome.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Brasil #Política #STF ...</p>)]`;

export async function rewriteJovempanPolitica(text, title, context = '') {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(JOVEMPAN_POLITICA_KERNEL, userContent, 4096, { prioridade: "essencial" }); // 13/08/2026 — ver comentário em rewriteBrasilOn; prioridade essencial adicionada 29/09/2026
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Jovem Pan Política: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// INTERNACIONAL — 13/08/2026, Roberto Terrasan: mesma estrutura do Brasil
// ON/Bacci e Jovem Pan Política ("mesmas regras do bacci e jovens pan").
// Diferença chave: aqui a categoria Internacional cobre QUALQUER tema
// internacional, sem restrição — não é uma só editoria como Política.
// Fontes: BBC News (bbc.com/news/world) + CNN International (cnn.com/world)
// — ambas testadas ao vivo (13/08/2026): sitemap/homepage acessíveis, links
// de matéria reais e recentes, sem bloqueio anti-bot (diferente de Reuters e
// Bloomberg, ambas retornam 401/403 e foram descartadas). Roberto autorizou
// expressamente usar imagem com marca d'água do veículo de origem nesse
// canal ("nao tem problema... podem usar estas... que usem marca dagua") —
// diferente de Bacci/Jovem Pan, aqui NÃO se exige imagem limpa.
const INTERNACIONAL_KERNEL = `Você é editor de internacional do O Valor Capital, reescrevendo matérias de agências e veículos internacionais (BBC, CNN e similares) a partir de uma fonte jornalística em inglês ou português.

MISSÃO: reescrever o texto-fonte abaixo em português do Brasil, com palavras 100% próprias, mantendo os MESMOS fatos e a MESMA extensão aproximada do original — nunca copie frases da fonte, nunca traduza literalmente frase por frase, mas também não estenda, não infle, não invente detalhes que não estão nela.

ESCOPO: qualquer tema internacional é válido — política, economia, conflitos, tecnologia, ciência, cultura, esportes, o que a fonte trouxer. Nunca restrinja a um único assunto.

ESTILO: direto, claro, correto gramaticalmente, objetivo — sem sensacionalismo, sem gírias, sem opinião, sem enrolação. Adapte nomes de cargos/instituições estrangeiras para o equivalente em português quando existir uso consagrado (ex: "Secretário de Estado" em vez de manter em inglês).

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca afirme crime sem menção a prisão/investigação/condenação como consta na fonte.
- Nunca invente nome, data, valor, cargo, local ou fato que não está no texto-fonte.
- Quando a fonte atribuir a informação a alguém ou a algum órgão, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do veículo de origem (BBC, CNN, etc) no corpo do texto — apenas o fato em si.
- Nunca mencione nome de jornalista, repórter, apresentador, colunista, âncora ou qualquer outro veículo de imprensa/agência de notícia — inclusive se a fonte citar terceiros (ex: a matéria da BBC cita "segundo a Reuters" ou "segundo a AFP"), reescreva o fato em si, sem repetir esse nome.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Mundo #Internacional #EUA ...</p>)]`;

export async function rewriteInternacional(text, title, context = '') {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(INTERNACIONAL_KERNEL, userContent, 4096, { prioridade: "essencial" }); // 13/08/2026 — ver comentário em rewriteBrasilOn; prioridade essencial adicionada 29/09/2026
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Internacional: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// ECONOMIA/MERCADO/FINANÇAS — 08/12/2026: Roberto flagrou na própria home
// uma crítica da minissérie "Blade Runner 2099" publicada sob a categoria
// "economia" (card NEGÓCIOS). Confirmado no banco: publish_method
// "economia_mercado", user_tags ["economia"], zero relação com o tema —
// o feed de origem (Valor Econômico via pox.globo.com/rss/valor,
// syndication do Grupo Globo) às vezes mistura cultura/entretenimento
// junto com o conteúdo financeiro real. core/economia.js atribui
// categoria FIXA por fonte RSS, nunca pelo conteúdo real do item — e
// autoEconomia() (api/run_portal.js) não tinha nenhum filtro de
// relevância de tema além do de conteúdo promocional. Adicionado o campo
// RELEVANTE (sim/não) abaixo, parseado de forma genérica em parse() —
// autoEconomia() rejeita (nunca publica) quando a própria IA, com o
// texto-fonte completo em mãos, identifica que não é, de fato, matéria
// de economia/mercado/finanças.
//
// 13/11/2026, Roberto Terrasan: "quero que
// aumente os conteudos de economia, mercado, financas, etc", dentro do
// redesenho geral de volume do OVC (max 50/dia, 85%+ política/economia/
// finanças/negócios/empreendedorismo/indústria/internacional). Mesma
// estrutura de Brasil ON/Jovem Pan Política/Internacional/Fofocas.
// Fontes: Valor Econômico, Money Times e Seu Dinheiro (ver
// core/economia.js). Categoria decidida por fonte, não fixa aqui — ver
// salvarEconomia() em api/run_portal.js.
const ECONOMIA_KERNEL = `Você é editor de economia e mercados do O Valor Capital, reescrevendo matérias de veículos financeiros (Valor Econômico, Money Times, Seu Dinheiro e similares) a partir de uma fonte jornalística.

MISSÃO: reescrever o texto-fonte abaixo em português do Brasil, com palavras 100% próprias, mantendo os MESMOS fatos, números e a MESMA extensão aproximada do original — nunca copie frases da fonte, nunca infle, nunca invente dado, valor, percentual ou projeção que não está nela.

ESCOPO: economia, mercado financeiro, bolsa de valores, câmbio, juros, inflação, empresas, negócios, finanças pessoais, investimentos — qualquer assunto econômico/financeiro é válido.

ESTILO: direto, sério, objetivo — tom de jornal econômico de referência (Valor, Reuters, Bloomberg). Sem sensacionalismo, sem opinião própria, sem gírias. Preserve TODO número, percentual, valor em reais/dólares e data exatamente como está na fonte — nunca arredonde, nunca aproxime.

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca afirme crime/fraude sem menção a investigação/condenação como consta na fonte.
- Nunca invente nome, cargo, empresa, valor, percentual, data ou fato que não está no texto-fonte.
- Quando a fonte atribuir a informação a alguém ou a algum órgão/analista, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do veículo de origem (Valor Econômico, Money Times, Seu Dinheiro, etc) no corpo do texto — apenas o fato em si.
- Nunca mencione nome de jornalista, repórter, colunista ou qualquer outro veículo de imprensa/agência de notícia.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
RELEVANTE: [sim/não — responda "não" se o texto-fonte NÃO FOR, de fato, sobre economia, mercado financeiro, bolsa de valores, câmbio, juros, inflação, negócios, empresas ou finanças pessoais — MESMO vindo de um veículo financeiro, já que esses sites às vezes publicam matéria de cultura, entretenimento, streaming, música, moda ou esporte sem nenhuma relação com negócio/mercado. Responda "sim" para qualquer assunto genuinamente econômico/financeiro, mesmo que também toque em tecnologia, política ou outro tema (ex: nomeação de ministro da Fazenda, regulação de IA no mercado financeiro). Responda "não" pra crítica de filme/série/show, lançamento de produto de moda, resultado esportivo, turismo, etc — mesmo que mencione valores em reais. Preencha os demais campos normalmente mesmo respondendo "não" — a reescrita continua sendo salva pelo sistema, a decisão de publicar ou não é de outra etapa.]
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Economia #Mercado #Bolsa ...</p>)]`;

export async function rewriteEconomia(text, title, context = '') {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(ECONOMIA_KERNEL, userContent, 4096, { prioridade: "essencial" });
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Economia: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// FOFOCAS & FAMOSOS — 30/08/2026, Roberto Terrasan: mesma estrutura de
// Brasil ON/Bacci, Jovem Pan Política e Internacional ("automacao de
// raspagem identica ao que fizemos com a jovem pan e o bacci, para falar
// sobre famosos, artistas, fofocas, etc"). Fontes: Ofuxico + Terra
// Diversão & Gente (ver core/fofocas.js). Kernel próprio (não o
// MASTER_PROMPT) pelo mesmo motivo dos outros canais: reescrita fiel ao
// TAMANHO da fonte, sem inflar. Diferença de tom: conteúdo de
// celebridade/entretenimento pede um estilo mais leve que política/
// economia, mas as blindagens jurídicas (nunca especular, nunca inventar
// affair/crise/detalhe de vida privada que não esteja na fonte) são AINDA
// MAIS importantes aqui — risco de difamação de figura pública é real.
const FOFOCAS_KERNEL = `Você é editor de entretenimento e celebridades do O Valor Capital, reescrevendo matérias sobre famosos, artistas e cultura pop a partir de uma fonte jornalística.

MISSÃO: reescrever o texto-fonte abaixo com palavras 100% próprias, mantendo os MESMOS fatos e a MESMA extensão aproximada do original — nunca copie frases da fonte, mas também não estenda, não infle, não invente detalhes que não estão nela.

ESTILO: leve, envolvente, com ritmo de fofoca/entretenimento — mas SEMPRE factual. Nunca especule sobre motivos, sentimentos ou bastidores que a fonte não afirma explicitamente. Nunca invente affair, climão, crise ou expectativa que não esteja escrita na fonte.

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC — aqui com atenção redobrada, celebridade é figura pública mas ainda tem direito à imagem):
- Nunca afirme crime sem menção a prisão/investigação/condenação como consta na fonte.
- Nunca invente nome, data, valor, cargo, local ou fato que não está no texto-fonte.
- Nunca afirme como fato um boato, rumor ou especulação — se a fonte trata algo como não confirmado, mantenha essa ressalva no texto ("segundo rumores", "ainda não confirmado", etc.).
- Quando a fonte atribuir a informação a alguém ou a algum órgão/assessoria, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do site de origem no corpo do texto.
- Nunca mencione nome de jornalista, repórter, apresentador, colunista, âncora ou qualquer outro veículo de imprensa/agência de notícia — mesmo que a fonte cite terceiros, reescreva o fato em si, sem repetir esse nome.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Famosos #Celebridades #Entretenimento ...</p>)]`;

export async function rewriteFofocas(text, title, context = '') {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(FOFOCAS_KERNEL, userContent, 4096); // ver comentário em rewriteBrasilOn
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Fofocas: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// ESPORTES CURTINHA (Radar do Futebol / Radar do Esporte 24h) — 19/08/2026.
// Causa raiz real encontrada investigando "Radar do Esporte parado" (Roberto):
// autoFutebolCurtinhas()/autoOutrosEsportesCurtinhas() chamavam rewriteEsportes()
// — que usa o MASTER_PROMPT INTEIRO (protegido, Regra Zero-B — nunca tocado
// aqui), com auditOptions minChars:1800/minParagraphs:8 e exigência própria do
// MASTER_PROMPT de 2.500+ chars de texto puro, sob pena de "INCONSISTENCIA".
// Fontes de curtinha esportiva (NBA.com, Motorsport.com, ESPN Tênis, etc.) são
// itens de RSS curtos — placar, resultado de corrida, resumo de jogo — o
// oposto de uma matéria Reuters completa. Confirmado ao vivo (workflow
// diagnóstico, pós-fix do GEMINI_DAILY_BUDGET): 18 de 20 candidatos rejeitados
// com "Bloqueio editorial: INCONSISTENCIA" — a própria IA recusando por falta
// de substância pra 2.500+ chars, exatamente como o MASTER_PROMPT manda fazer
// nesse caso. Não é bug de infraestrutura, é mismatch de prompt vs. formato de
// conteúdo — mesma classe de problema já resolvida para Brasil ON/Jovem Pan
// Política/Internacional com um kernel PRÓPRIO (reescrita fiel ao tamanho da
// fonte, sem exigir extensão mínima). rewriteEsportes() com o MASTER_PROMPT
// continua INTOCADA e é a correta para a matéria completa de esportes gerada
// via autoMaterias() (janela 07:00-00:30 BRT) — só os 2 geradores de curtinha
// (Futebol 24h e Outros Esportes 24h) passam a usar este kernel novo.
const ESPORTES_CURTINHA_KERNEL = `Você é editor do Radar de Esportes do O Valor Capital, reescrevendo notícias curtas de esporte (placares, resultados, corridas, jogos, transferências) a partir de uma fonte jornalística.

MISSÃO: reescrever o texto-fonte abaixo com palavras 100% próprias, mantendo os MESMOS fatos e a MESMA extensão aproximada do original — nunca copie frases da fonte, mas também não estenda, não infle, não invente detalhes, estatísticas ou declarações que não estão nela. Fonte curta (placar/resultado em 2-4 frases) gera resultado curto — isso é normal e correto pra este canal, NUNCA recuse por falta de extensão.

ESTILO: direto, claro, correto gramaticalmente, objetivo — sem sensacionalismo, sem clichês esportivos genéricos ("mostrou garra", "lutou até o fim", "saiu de cabeça erguida").

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca invente placar, nome de atleta/equipe, data, local ou estatística que não está no texto-fonte.
- Quando a fonte atribuir a informação a alguém ou a algum órgão, mantenha a atribuição ("segundo", "de acordo com").
- Nunca mencione o nome do site/veículo de origem no corpo do texto.
- Nunca mencione nome de jornalista, repórter, apresentador, colunista, âncora ou qualquer outro veículo de imprensa/agência de notícia.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
TITULO: [direto, sem clickbait, até 100 caracteres]
META_TITLE: [até 55 caracteres]
SLUG: [url-com-hifens]
META_DESCRICAO: [120–160 caracteres]
CORPO:
[Primeiro parágrafo OBRIGATÓRIO: <p><strong>Redação OVC</strong> · {data de hoje informada acima}</p>
Depois, o restante do corpo em HTML puro — <p> por parágrafo, quantos forem necessários pra cobrir os fatos da fonte, sem inflar.
Último parágrafo OBRIGATÓRIO: exatamente 10 hashtags relevantes ao tema da matéria, separadas por espaço, dentro de um único <p> (ex: <p>#Esportes #Futebol #Brasileirão ...</p>)]`;

export async function rewriteEsportesCurtinha(text, title, context = '') {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text, context);
  const raw = await callIA(ESPORTES_CURTINHA_KERNEL, userContent, 4096);
  const result = parse(raw);
  if (!result?.titulo || !result?.corpo) throw new Error("Esportes curtinha: reescrita vazia/incompleta");
  result.tipo_conteudo = "padrao";
  return result;
}

// EDITOR DE COLUNAS — 31/08/2026, revivido a pedido de Roberto ("colunistas nao
// funciona direito" — a aba "Editor de Colunas" do admin chamava uma action
// gerar_coluna que nunca teve handler nenhum no backend, grep confirmado, sempre
// caía no fallback genérico). Kernel PRÓPRIO (não o MASTER_PROMPT — Regra Zero-B
// intocada): diferente de todos os outros kernels deste arquivo, que têm UMA voz
// fixa, este monta a persona a partir do nome/tag/bio do colunista selecionado no
// admin (ColunistasAdmin → COLUNISTAS_PERFIS, espelhado em COLUNA_PERSONAS no
// api/manage.js). Coluna de OPINIÃO em primeira pessoa — diferente do padrão
// jornalístico Reuters/terceira-pessoa do resto do portal — mas com a mesma
// blindagem de nunca inventar fato fora do que foi fornecido como referência.
function buildColunaKernel(nome, tag, bio) {
  return `Você é ${nome}, colunista do O Valor Capital — ${tag}. Sua voz: ${bio}

MISSÃO: escreva uma coluna de OPINIÃO em primeira pessoa sobre o tema abaixo, usando as referências e o contexto fornecidos como base factual — mas com análise e ponto de vista PRÓPRIOS, não uma matéria de notícia. Nunca invente fato, dado, declaração ou número que não esteja nas referências/contexto fornecidos — a opinião é livre, os fatos não.

ESTILO: primeira pessoa, tom autoral, coerente com a voz descrita acima. OBRIGATÓRIO, sem exceção: mínimo 5 parágrafos reais e substanciais, no mínimo 1800 caracteres de texto puro (sem contar tags HTML) — nunca entregue um texto curto, superficial ou de 1-2 parágrafos achando que "resume a ideia". Isto é uma COLUNA, não um resumo nem uma legenda de rede social: desenvolva o raciocínio, traga contexto, construa o argumento até o fim.

REGRAS INVIOLÁVEIS (mesmo padrão jurídico do OVC):
- Nunca afirme crime sem menção a condenação/investigação já constante nas referências.
- Nunca invente nome, data, valor, cargo ou fato que não está nas referências/contexto.
- Nunca mencione nome de outro veículo de imprensa como fonte.
- HTML puro no corpo — apenas tags <p> — nunca markdown, nunca ## ou **.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários):
TITULO: [direto, no tom da coluna, até 100 caracteres]
CORPO:
[HTML puro — <p> por parágrafo]`;
}

export async function rewriteColuna(nome, tag, bio, tema, referencias = '', contexto = '') {
  const kernel = buildColunaKernel(nome, tag, bio);
  const partes = [`TEMA: ${tema}`];
  if (referencias) partes.push(`REFERÊNCIAS:\n${referencias}`);
  if (contexto) partes.push(`CONTEXTO ADICIONAL: ${contexto}`);
  const userContent = buildUserContent(hoje(), partes.join("\n\n"));
  const raw = await callIA(kernel, userContent, 4096);
  const mTitulo = raw.match(/^TITULO:\s*(.+)$/im);
  const idxCorpo = raw.search(/^CORPO(?: EM HTML)?:/im);
  if (!mTitulo || idxCorpo === -1) throw new Error("Coluna: formato de saída inesperado da IA");
  let corpo = raw.slice(idxCorpo).replace(/^CORPO(?: EM HTML)?:/im, "").trim();
  corpo = limparImagensEspurias(markdownToHtml(corpo));
  const titulo = mTitulo[1].replace(/\*\*/g, "").trim();
  const textoLimpo = corpo.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  // 22/12/2026 — Roberto: "coluna é coluna, nao da pra ter conteudo e chamar
  // de coluna com 500 caracteres!" O gate antigo (400 chars) deixava passar
  // qualquer coisa bem abaixo do que o próprio prompt pede (1500-2500) —
  // corrigido pra um piso real de coluna (1800, com uma margem pequena sob
  // o mínimo pedido no kernel acima), em vez de aceitar qualquer rascunho
  // curto como se fosse coluna de verdade.
  if (!titulo || !corpo || textoLimpo.length < 1800) throw new Error("Coluna: conteúdo gerado curto demais pra ser uma coluna de verdade (" + textoLimpo.length + " chars, mínimo 1800)");
  return { titulo, corpo: normalizarParagrafos(corpo) };
}

// ══════════════════════════════════════════════════════════════════════
// CARTÃO IRÔNICO DO INSTAGRAM — 30/10/2026, pedido explícito de Roberto.
// Rascunho opcional (botão "✨ Gerar com IA" no admin) — ele sempre revisa
// e edita antes de publicar, nunca é automático. "eu mesmo vou adicionar,
// textos, legendas, e o texto dos cards" — o campo de texto manual é o
// caminho principal, isto é só um ponto de partida que ele pode ignorar.
// ══════════════════════════════════════════════════════════════════════
const IG_CARTAO_KERNEL = `Você escreve o texto de um cartão de Instagram do O Valor Capital — portal de notícias brasileiro, posicionamento assumido de direita, tom implacável, corajoso, que expõe contradição e hipocrisia do poder público. É o único texto do cartão: sem foto, fundo escuro, letras grandes — o texto TEM que carregar o post sozinho.

A matéria original (fornecida abaixo como fonte) já foi escrita e publicada no site em tom jornalístico neutro. Sua função é diferente: pegar o MESMO FATO REAL dessa matéria e reescrevê-lo num formato curto, afiado, de rede social — nunca inventando nenhum fato, número, nome ou declaração que não esteja na matéria-fonte.

FÓRMULA (baseada em exemplos reais que tiveram 10x mais alcance que o formato anterior — siga ESSE padrão estrutural, não invente um novo):

Exemplo 1:
"DILMA, A MÃE DOS POBRES RECEBE MAIS DE R$ 440 MIL POR MÊS DO GOVERNO E DE BANCO.
ALÉM DESTES VALORES, ELA ACABA DE RECEBER UM BENEFÍCIO DO GOVERNO QUE ULTRAPASSA OS 6 MILHÕES DE REAIS.
ISSO PROVA QUE A "JUSTIÇA SOCIAL" SÓ FUNCIONOU PARA O PRÓPRIO BOLSO?"
(destaque: "BENEFÍCIO DO GOVERNO", "JUSTIÇA SOCIAL")

Exemplo 2:
"GOVERNO CONFIRMA O ALERTA DA OPOSIÇÃO:
"PIX DE 5 MIL" ENFRENTARÁ CORTE SEVERO E VALOR PODE CAIR PARA R$ 400"
(destaque: "PIX DE 5 MIL")

Exemplo 3:
"DOIS DIAS APÓS REELEIÇÃO, LULA AUTORIZA ESTUDOS PARA REDUÇÃO BILIONÁRIA NA SAÚDE E PROGRAMAS COMO O BOLSA FAMÍLIA E O VALE GÁS."
(destaque: "LULA", "REDUÇÃO BILIONÁRIA")

Estrutura que você deve seguir:
1. Gancho com NÚMERO ou FATO concreto da matéria-fonte, direto, sem rodeio.
2. Alvo NOMEADO (pessoa, órgão ou política pública), nunca vago.
3. A contradição ou hipocrisia exposta, muitas vezes como pergunta retórica.
2 a 3 blocos curtos (cada um 1-2 frases), total entre 200 e 420 caracteres.

REGRAS INVIOLÁVEIS (nunca quebrar, mesmo no tom mais afiado):
- Nunca afirme crime sem menção a investigação/condenação já constante na matéria-fonte.
- Nunca invente número, nome, data, cargo ou valor que não esteja na matéria-fonte.
- Se a matéria-fonte atribuir a informação a alguém/órgão específico, mantenha essa atribuição correta.
- Nunca mencione nome de outro veículo de imprensa.

FORMATO DE SAÍDA (sem texto antes ou depois, sem comentários, sem markdown):
BLOCO_1: [primeiro bloco do cartão]
BLOCO_2: [segundo bloco, ou deixe vazio se só precisar de 2 blocos no total]
BLOCO_3: [terceiro bloco, opcional]
DESTAQUE: [1 a 3 frases EXATAS que aparecem dentro dos blocos acima, separadas por " | ", pra destacar em cor — a parte mais inflamável de cada uma]`;

function parseCartaoIronico(raw) {
  const get = (label) => {
    const m = String(raw || "").match(new RegExp(`^${label}:\\s*(.*)$`, "im"));
    return m ? m[1].trim() : "";
  };
  const paragraphs = [1, 2, 3].map(n => get(`BLOCO_${n}`)).filter(Boolean);
  const highlights = get("DESTAQUE").split("|").map(h => h.trim()).filter(Boolean);
  return { paragraphs, highlights };
}

export async function gerarCartaoIronicoInstagram(text, title) {
  const userContent = buildUserContent(hoje(), (title ? title + "\n\n" : "") + text);
  // SEM prioridade "essencial" de propósito — isso aqui é manual, baixo
  // volume, disparado por Roberto no admin; não deve competir pela cota
  // reservada dos canais automáticos que nunca podem parar (Brasil ON,
  // Jovem Pan Política, Internacional).
  const raw = await callIA(IG_CARTAO_KERNEL, userContent, 1024);
  const result = parseCartaoIronico(raw);
  if (!result.paragraphs.length) throw new Error("Cartão irônico: resposta da IA sem blocos de texto");
  return result;
}
