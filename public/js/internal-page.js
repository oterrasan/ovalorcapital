(function(){
  // Detectar ?id= na URL PRIMEIRO
  var params = new URLSearchParams(window.location.search);
  var id = params.get('id');

  if (id) {
    // MODO MATERIA — renderiza artigo completo
    document.addEventListener('DOMContentLoaded', function(){
      fetch('/api/portal-posts?id=' + encodeURIComponent(id))
        .then(function(res){ return res.ok ? res.json() : null; })
        .then(function(p){
          if (!p || !p.titulo) return;

          document.title = p.titulo + ' | O Valor Capital';

          var data = p.data
            ? new Date(p.data).toLocaleDateString('pt-BR',{day:'2-digit',month:'long',year:'numeric'})
            : '';

          // 07/12/2026 — Task #10: /api/portal-posts devolve o corpo real em
          // p.conteudo (HTML pronto, com os próprios <p>) e o resumo curto
          // em p.comentario_fixado (texto puro) — nunca p.corpo/p.resumo,
          // que não existem na resposta real (formatPost() em
          // api/portal-posts.js). Esta branch (modo "?id=" sem redirect
          // servidor, ver comentário no topo do arquivo) hoje praticamente
          // não executa mais em produção, mas não há motivo pra deixar
          // renderizar corpo sempre vazio se algum dia rodar.
          var corpo = p.conteudo
            ? p.conteudo
            : (p.comentario_fixado ? '<p style="font-size:16px;line-height:1.9;margin:0 0 16px;">' + p.comentario_fixado + '</p>' : '');

          var heroEl = document.querySelector('[data-hero-card]');
          if (heroEl) {
            heroEl.innerHTML =
              '<article class="ovc-story-card" style="padding:0;">'
                + '<div style="max-width:820px;">'
                  + (p.imagem ? '<img src="' + p.imagem + '" alt="" style="width:100%;max-height:420px;object-fit:cover;border-radius:12px;margin-bottom:24px;" onerror="this.style.display=\'none\'">' : '')
                  + '<div style="font-size:12px;color:var(--ovc-muted,#64748b);margin-bottom:10px;text-transform:uppercase;letter-spacing:.05em;">Redação OVC · ' + data + '</div>'
                  + '<h1 style="font-size:28px;font-weight:800;line-height:1.25;margin:0 0 16px;">' + (p.titulo || '') + '</h1>'
                  + (p.subtitulo ? '<p style="font-size:17px;color:var(--ovc-muted,#64748b);margin:0 0 20px;line-height:1.5;">' + p.subtitulo + '</p>' : '')
                  + '<div style="border-top:2px solid var(--ovc-line,#e2e8f0);padding-top:20px;">' + corpo + '</div>'
                + '</div>'
              + '</article>';
          }

          // Limpar listas de categoria
          ['[data-main-list]','[data-local-list]','[data-rail-list]','[data-topic-grid]'].forEach(function(sel){
            var el = document.querySelector(sel);
            if (el) el.innerHTML = '';
          });
        })
        .catch(function(e){ console.warn('OVC materia:', e.message); });
    });
    return; // NAO executa modo categoria
  }

  // MODO CATEGORIA — sem ?id=
  document.addEventListener('DOMContentLoaded', function(){
    var slug = document.body.dataset.category;

    // VC é área institucional — sem feed de artigos
    if (slug === 'vc') return;

    if (typeof OVC !== 'undefined' && OVC.applyCategoryColor) {
      OVC.applyCategoryColor(slug);
    }

    // 07/12/2026 — Task #10 (auditoria): CAT_PATH/LABEL tinham a taxonomia
    // EXTINTA (educacao, mercados, seguros, tributacao/regulacao separados,
    // parcerias, variedades, investigativo, seguranca, cultura, profissoes,
    // vagas, concursos, imoveis, esg, defesa, religiao — todas consolidadas
    // há tempos nas categorias atuais) e nem incluíam "brasil-on"/"giro",
    // duas das categorias mais usadas hoje — qualquer post dessas duas caía
    // no fallback "politica" (link errado) com o rótulo "Geral" (exibição
    // errada). buildUrl() também gerava link antigo /categoria/?id=XXXX em
    // vez da URL real (/categoria/titulo-slug-id8/) — causa raiz já
    // corrigida no servidor (api/category.js, 04/11/2026: qualquer ?id=
    // hoje é 301 pra URL real, nunca mais termina em página quebrada), mas
    // o link ainda saía com 1 redirect a mais do que precisa.
    //
    // Fix: cada post que chega aqui (via /api/portal-posts) já vem com
    // p.url pronto, calculado no servidor com a taxonomia atual de verdade
    // (api/portal-posts.js's formatPost()/normalizeCat()) — mesmo padrão já
    // usado em ovc-radar-widget.js (Task #14). buildUrl() só usa p.url
    // direto; LABEL mantido só pra exibição, com o mesmo mapa canônico de
    // api/article.js's CAT_LABEL (ativas + legado, pra nunca cair em
    // "Geral" por engano se algum dado antigo não normalizado aparecer).
    var LABEL = {
      'brasil-on':'Brasil On', politica:'Política', economia:'Economia',
      financas:'Finanças', negocios:'Negócios', tecnologia:'Tecnologia',
      internacional:'Internacional', industria:'Indústria', familia:'Família',
      esportes:'Esportes', giro:'Giro', colunistas:'Colunistas', vc:'Colunistas',
      // Legado (artigos antigos com user_tags antigas)
      investimentos:'Finanças', seguros:'Finanças', mercados:'Finanças',
      saude:'Brasil On', carreira:'Brasil On', imoveis:'Brasil On',
      cultura:'Brasil On', religiao:'Brasil On', educacao:'Brasil On',
      variedades:'Brasil On', investigativo:'Brasil On', seguranca:'Brasil On',
      esg:'Brasil On', defesa:'Brasil On', profissoes:'Brasil On',
      vagas:'Brasil On', concursos:'Brasil On', parcerias:'Negócios',
      tributos:'Economia', tributacao:'Economia', regulacao:'Economia',
      geral:'Política'
    };

    function buildUrl(p){
      return p.url || ('/' + (LABEL[p.categoria] ? p.categoria : 'politica') + '/');
    }

    function dataBr(dt){
      if(!dt) return '';
      try{ return new Date(dt).toLocaleDateString('pt-BR',{day:'2-digit',month:'short',year:'numeric'}); }
      catch(_){ return ''; }
    }

    function label(c){ return LABEL[c]||c||'Geral'; }

    function renderMini(p){
      var url = buildUrl(p);
      return '<article class="ovc-mini-item" style="cursor:pointer;display:flex;gap:10px;padding:10px 0;border-bottom:1px solid var(--ovc-line,#e2e8f0);" onclick="location.href=\'' + url + '\'">' +
        (p.imagem ? '<a href="' + url + '" style="flex-shrink:0;"><img src="' + p.imagem + '" alt="" style="width:80px;height:60px;object-fit:cover;border-radius:6px;" onerror="this.parentElement.style.display=\'none\'"></a>' : '') +
        '<div style="flex:1;">'
          + '<div style="font-size:11px;color:var(--ovc-muted,#64748b);margin-bottom:4px;">Redação OVC</div>'
          + '<h4 style="font-size:14px;font-weight:600;line-height:1.35;margin:0 0 4px;"><a href="' + url + '" style="color:inherit;text-decoration:none;">' + (p.titulo||'') + '</a></h4>'
          + '<div style="font-size:11px;color:var(--ovc-muted,#64748b);">' + dataBr(p.data) + '</div>'
        + '</div>'
      + '</article>';
    }

    fetch('/api/portal-posts?limit=60')
      .then(function(res){ return res.json(); })
      .then(function(json){
        var all = (json.posts||[]).filter(function(p){ return p.titulo && p.titulo.length > 0; });
        if (!all.length) return;

        // p.categoria já vem normalizado/canônico do servidor (ver comentário
        // acima) — compara direto, sem precisar remapear de novo aqui.
        var filtered = slug
          ? all.filter(function(p){
              return p.categoria === slug || (p.tags && p.tags.indexOf(slug) !== -1);
            })
          : all;

        var toShow = filtered;

        // Hero
        var heroEl = document.querySelector('[data-hero-card]');
        if (heroEl && toShow[0]) {
          var p = toShow[0];
          var url = buildUrl(p);
          heroEl.innerHTML =
            '<article class="ovc-story-card" style="cursor:pointer;" onclick="location.href=\'' + url + '\'">' +
              (p.imagem ? '<a href="' + url + '"><img src="' + p.imagem + '" alt="" style="width:100%;height:220px;object-fit:cover;border-radius:8px;margin-bottom:12px;" onerror="this.style.display=\'none\'"></a>' : '') +
              '<div>' +
                '<div style="font-size:11px;color:var(--ovc-accent,#2563eb);font-weight:600;margin-bottom:6px;">' + label(p.categoria) + '</div>' +
                '<h2 style="font-size:20px;font-weight:800;line-height:1.25;margin:0 0 8px;"><a href="' + url + '" style="color:inherit;text-decoration:none;">' + (p.titulo||'') + '</a></h2>' +
                '<p style="font-size:13px;color:var(--ovc-muted,#64748b);margin:0 0 8px;">' + (p.comentario_fixado||'').slice(0,140) + '</p>' +
                '<div style="font-size:11px;color:var(--ovc-muted,#64748b);">Redação OVC · ' + dataBr(p.data) + '</div>' +
              '</div>' +
            '</article>';
        }

        function safeRender(selector, items){
          var el = document.querySelector(selector);
          if (el) el.innerHTML = items.map(renderMini).join('');
        }

        safeRender('[data-main-list]', toShow.slice(1,5));
        safeRender('[data-local-list]', toShow.slice(5,8));
        safeRender('[data-rail-list]', toShow.slice(8,11));

        var topicGrid = document.querySelector('[data-topic-grid]');
        if (topicGrid) {
          var titles = (document.body.dataset.topicTitles||'').split('|');
          var bottom = toShow.slice(11,20);
          var groups = [0,1,2].map(function(idx){ return bottom.slice(idx*3,idx*3+3); });
          topicGrid.innerHTML = groups.map(function(group,idx){
            return '<section class="ovc-panel ovc-topic-box">'
              + '<h3>' + (titles[idx]||label(slug)) + '</h3>'
              + group.map(renderMini).join('')
            + '</section>';
          }).join('');
        }
      })
      .catch(function(e){ console.warn('OVC internal-page:', e.message); });
  });
})();
