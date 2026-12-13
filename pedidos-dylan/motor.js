/* Motor de descontos em cascata — usado por index.html, admin.html e testes.
   Nenhum percentual/condição fica aqui: tudo vem do politicas.json. */
(function (root) {
  var TZ = '-03:00'; // Brasília (sem horário de verão)

  function up(s) { return String(s == null ? '' : s).trim().toUpperCase(); }

  function round2(x) { return Math.round(x * 100 + 1e-7) / 100; }

  function brl(n) {
    var neg = n < 0; n = Math.abs(n);
    var p = n.toFixed(2).split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '-' : '') + 'R$ ' + p[0] + ',' + p[1];
  }

  // "2026-12-31" | "2026-12-31T18:00" -> Date (fuso de Brasília). fim=true: data sem hora vale até 23:59:59
  function parseBR(s, fim) {
    if (!s) return null;
    s = String(s).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += fim ? 'T23:59:59.999' : 'T00:00:00';
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) s += fim ? ':59.999' : ':00';
    var d = new Date(s + TZ);
    return isNaN(d.getTime()) ? null : d;
  }

  function dentroValidade(regra, agora) {
    var v = regra.validade; if (!v) return true;
    var i = parseBR(v.inicio, false), f = parseBR(v.fim, true);
    if (i && agora < i) return false;
    if (f && agora > f) return false;
    return true;
  }

  function vigente(regra, agora) { return regra.ativa !== false && dentroValidade(regra, agora); }

  // quantidade mínima do produto: fixa (qtd_min_produto) ou, com acima_embalagem, embalagem do item + 1
  function minQtd(c, item) { return (c.acima_embalagem && item.emb > 0) ? item.emb + 1 : (c.qtd_min_produto || 2); }

  // promoções: empresa.promocoes[] com validade; se vigente e "substitui_politica", suas regras trocam as da política normal
  function promosVigentes(empresa, agora) {
    return ((empresa && empresa.promocoes) || []).filter(function (p) { return vigente(p, agora); });
  }
  function regrasVigentes(empresa, agora) {
    var ps = promosVigentes(empresa, agora).filter(function (p) { return p.substitui_politica; });
    if (ps.length) {
      var rs = [];
      ps.forEach(function (p) { (p.regras || []).forEach(function (r) { rs.push(r); }); });
      return rs.filter(function (r) { return vigente(r, agora); });
    }
    return ((empresa && empresa.regras) || []).filter(function (r) { return vigente(r, agora); });
  }
  // brinde "compre X leve Y" do mesmo produto: devolve {compre, leve, promo} ou null
  function brindeRegra(empresa, item, agora) {
    var ps = promosVigentes(empresa, agora), res = null;
    ps.forEach(function (p) {
      (p.brindes || []).forEach(function (b) {
        var ok = true;
        if (b.marcas && b.marcas.length && b.marcas.map(up).indexOf(up(item.marca)) < 0) ok = false;
        if (b.codigos && b.codigos.length && b.codigos.map(up).indexOf(up(item.codigo)) < 0) ok = false;
        if (ok && !res) res = { compre: b.compre, leve: b.leve, promo: p };
      });
    });
    return res;
  }

  function aplica(regra, item, ctx) {
    var c = regra.condicao || {};
    if (c.regiao && c.regiao !== ctx.regiao) return false;
    if (c.marcas && c.marcas.length && c.marcas.map(up).indexOf(up(item.marca)) < 0) return false;
    if (c.codigos && c.codigos.length && c.codigos.map(up).indexOf(up(item.codigo)) < 0) return false;
    switch (regra.tipo) {
      case 'quantidade_por_produto': return item.qtd >= minQtd(c, item);
      case 'minimo_skus': return ctx.skus >= (c.skus_min || 2);
      case 'regiao': return !!c.regiao;
      default: return true; // comercial, promocao
    }
  }

  // itens: [{codigo, marca, preco (tabela da região), qtd, ...}]
  function calcular(empresa, regiao, itens, agora) {
    agora = agora || new Date();
    var regras = regrasVigentes(empresa, agora);
    var linhas = itens.filter(function (i) { return i.qtd > 0; });
    var skus = {}; linhas.forEach(function (i) { skus[i.codigo] = 1; });
    var ctx = { regiao: regiao, skus: Object.keys(skus).length };
    var out = linhas.map(function (it) {
      var f = 1, desc = [];
      regras.forEach(function (r) {
        if (aplica(r, it, ctx)) { f *= (1 - r.percentual / 100); desc.push({ id: r.id, nome: r.nome, tipo: r.tipo, percentual: r.percentual }); }
      });
      var unit = round2(it.preco * f);
      var o = {}; for (var k in it) o[k] = it[k];
      var br = brindeRegra(empresa, it, agora);
      o.brinde = br ? Math.floor(it.qtd / br.compre) * (br.leve - br.compre) : 0;
      o.descontos = desc; o.unitario = unit; o.subtotal = round2(unit * it.qtd);
      return o;
    });
    var total = round2(out.reduce(function (a, i) { return a + i.subtotal; }, 0));
    return { linhas: out, total: total, skus: ctx.skus };
  }

  // Data/hora no fuso de Brasília
  function agoraBR(d) {
    d = d || new Date();
    var f = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    var p = {}; f.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    if (p.hour === '24') p.hour = '00';
    return { data: p.day + '/' + p.month + '/' + p.year, hora: p.hour + ':' + p.minute, numero: p.year + p.month + p.day + '-' + p.hour + p.minute };
  }

  function validarPrecos(d) {
    if (!d || !Array.isArray(d.itens) || !d.itens.length) throw new Error('arquivo de preços vazio ou inválido');
    var seen = {};
    d.itens.forEach(function (i, n) {
      if (!i.codigo) throw new Error('item ' + (n + 1) + ' sem código');
      if (seen[i.codigo]) throw new Error('código duplicado: ' + i.codigo);
      seen[i.codigo] = 1;
      if (typeof i.preco !== 'number' || !(i.preco > 0)) throw new Error('item ' + i.codigo + ' sem preço válido');
    });
    return d;
  }

  var Motor = { calcular: calcular, vigente: vigente, dentroValidade: dentroValidade, parseBR: parseBR, brl: brl, round2: round2, agoraBR: agoraBR, regrasVigentes: regrasVigentes, promosVigentes: promosVigentes, brindeRegra: brindeRegra, validarPrecos: validarPrecos };
  if (typeof module !== 'undefined' && module.exports) module.exports = Motor; else root.Motor = Motor;
})(typeof window !== 'undefined' ? window : this);
