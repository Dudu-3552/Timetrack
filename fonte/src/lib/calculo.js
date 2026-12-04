// Cálculo de horas trabalhadas (usa o fuso horário do navegador). Tudo em milissegundos.
export const MAX_TURNO = 16 * 3600 * 1000;   // mesma regra do servidor: entrada sem saída há mais tempo = esquecida
export const CARGA_PADRAO_MIN = 480;         // 8 h: jornada normal máxima por dia no Brasil (CLT)
export const CARGA_MAX_MIN = 480;
export const EXTRA_MAX_DIA_MS = 2 * 3600 * 1000;   // limite legal de horas extras por dia (CLT, art. 59): 2 h

export const Calculo = {
  inicioDia(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); },
  inicioSemana(t) { const d = new Date(this.inicioDia(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); },   // segunda-feira
  inicioMes(t) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); },
  somarDias(t, n) { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); },
  somarMeses(t, n) { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime(); },

  // Intervalo [início, fim) do dia, da semana ou do mês que contém a data `ref`
  periodo(tipo, ref) {
    if (tipo === 'dia') { const i = this.inicioDia(ref); return [i, this.somarDias(i, 1)]; }
    if (tipo === 'semana') { const i = this.inicioSemana(ref); return [i, this.somarDias(i, 7)]; }
    const i = this.inicioMes(ref); return [i, this.somarMeses(i, 1)];
  },

  // Junta entradas e saídas (em ordem de data) em turnos. Turno aberto conta até agora.
  intervalos(regs, agora = Date.now()) {
    const out = []; let abertura = null;
    for (const r of regs) {
      if (r.tipo === 'entrada') {
        if (abertura !== null) out.push({ ini: abertura, fim: null, incompleto: true });
        abertura = r.data;
      } else if (abertura !== null) { out.push({ ini: abertura, fim: r.data }); abertura = null; }
    }
    if (abertura !== null) {
      if (agora - abertura <= MAX_TURNO) out.push({ ini: abertura, fim: agora, aberto: true });
      else out.push({ ini: abertura, fim: null, incompleto: true });
    }
    return out;
  },

  // Tempo trabalhado dentro de [ini, fim)
  total(ints, ini, fim) {
    let ms = 0;
    for (const i of ints) if (i.fim !== null) ms += Math.max(0, Math.min(i.fim, fim) - Math.max(i.ini, ini));
    return ms;
  },

  // ---------- carga horária e hora extra
  // Hora extra = o que o funcionário trabalhou NO DIA além da carga horária diária definida pela empresa.
  // Cada dia é calculado separadamente (um dia curto não "compensa" um dia longo). Turno aberto conta até agora.
  cargaMs(min) { return Math.max(0, Number(min) || CARGA_PADRAO_MIN) * 60000; },
  // "carga" pode ser um número (ms, vale para todo dia) ou uma função dia → ms (veja agenda): dia de folga espera 0 h
  esperado(carga, d0) { return typeof carga === 'function' ? carga(d0) : carga; },
  dia(ints, d0, carga) {
    const cargaMs = this.esperado(carga, d0);
    const trabalhado = this.total(ints, d0, this.somarDias(d0, 1));
    const extra = Math.max(0, trabalhado - cargaMs);
    return { trabalhado, extra, esperado: cargaMs, restante: Math.max(0, cargaMs - trabalhado), normal: Math.min(trabalhado, cargaMs), alerta: extra > EXTRA_MAX_DIA_MS };
  },
  // Soma das horas extras dia a dia dentro de [ini, fim)
  extras(ints, carga, ini, fim) {
    let ms = 0;
    for (let d0 = this.inicioDia(ini); d0 < fim; d0 = this.somarDias(d0, 1)) ms += this.dia(ints, d0, carga).extra;
    return ms;
  },
  // Chave AAAA-MM-DD do dia (no fuso do navegador): é o formato das folgas da empresa
  chaveDia(t) { const d = new Date(t); return `${d.getFullYear()}-${this.p2(d.getMonth() + 1)}-${this.p2(d.getDate())}`; },
  // Agenda de trabalho: carga nos dias de expediente da empresa; 0 nos dias que não são de trabalho (fim de semana, feriado/folga).
  // Tudo o que se trabalha num dia sem expediente conta como hora extra. Sem as regras da empresa, todo dia vale a carga.
  agenda(cargaMs, politica) {
    if (!politica) return cargaMs;
    const dias = new Set(politica.dias_semana || [1, 2, 3, 4, 5]), folgas = new Set((politica.folgas || []).map(f => f.data));
    return d0 => (dias.has(new Date(d0).getDay()) && !folgas.has(this.chaveDia(d0)) ? cargaMs : 0);
  },

  porFuncionario(regs) {
    const mapa = new Map();
    for (const r of regs) { if (!mapa.has(r.funcionario_id)) mapa.set(r.funcionario_id, []); mapa.get(r.funcionario_id).push(r); }
    return mapa;
  },

  // Situação atual de um funcionário a partir dos seus registros (em ordem)
  situacao(regs, agora = Date.now()) {
    const ints = this.intervalos(regs, agora), aberto = ints.find(i => i.aberto);
    const [d0, d1] = this.periodo('dia', agora);
    return { trabalhando: !!aberto, desde: aberto ? aberto.ini : null, ints, hojeFechado: this.total(ints.filter(i => !i.aberto), d0, d1) };
  },

  // ---------- formatação
  p2(n) { return String(n).padStart(2, '0'); },
  hms(ms) { const s = Math.max(0, Math.floor(ms / 1000)); return `${this.p2(Math.floor(s / 3600))}:${this.p2(Math.floor(s / 60) % 60)}:${this.p2(s % 60)}`; },
  hm(ms) { const min = Math.round(ms / 60000); return `${Math.floor(min / 60)}h ${this.p2(min % 60)}min`; },
  horasCarga(min) { const h = min / 60; return Number.isInteger(h) ? `${h}h` : `${Math.floor(h)}h${this.p2(min % 60)}`; },   // 480 → 8h · 390 → 6h30
  hmExtra(ms) { const min = Math.round(ms / 60000); return min <= 0 ? '—' : `+${Math.floor(min / 60)}h${this.p2(min % 60)}`; },
  hora(t) { return new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); },
  dataCurta(t) { return new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }); },
  diaExtenso(t) {
    const hoje = this.inicioDia(Date.now()), d = this.inicioDia(t);
    if (d === hoje) return 'Hoje';
    if (d === this.somarDias(hoje, -1)) return 'Ontem';
    const s = new Date(t).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  },
  rotuloPeriodo(tipo, ref) {
    const [i, f] = this.periodo(tipo, ref), fmt = (t, o) => new Date(t).toLocaleDateString('pt-BR', o);
    if (tipo === 'dia') return this.diaExtenso(i) === 'Hoje' ? 'Hoje' : fmt(i, { day: '2-digit', month: 'short', year: 'numeric' });
    if (tipo === 'semana') return `${fmt(i, { day: '2-digit', month: 'short' })} – ${fmt(f - 1, { day: '2-digit', month: 'short' })}`;
    const m = fmt(i, { month: 'long', year: 'numeric' }); return m.charAt(0).toUpperCase() + m.slice(1);
  },
  iniciais(nome) { return String(nome || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase(); }
};
