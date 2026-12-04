// Salário, hora extra e desconto — tudo calculado aqui, na tela, a partir dos registros de ponto e das regras da empresa.
// Por isso o valor "corre" em tempo real: a cada segundo trabalhado além da carga, a hora extra cresce.
import { Calculo } from './calculo.js';

export const HORA = 3600 * 1000;
export const SALARIO_MINIMO_PADRAO = 1621;
export const POLITICA_PADRAO = {
  extra_modo: 'percentual', extra_valor: 50, desc_ativo: false, desc_modo: 'percentual', desc_valor: 100, desc_desde: null,
  dias_semana: [1, 2, 3, 4, 5], folgas: []
};

const formato = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = v => formato.format(Number.isFinite(v) ? v : 0);
const arred = v => Math.round((v + Number.EPSILON) * 100) / 100;

export const Pagamento = {
  politica(p) { return { ...POLITICA_PADRAO, ...(p || {}) }; },

  // Horas pagas pelo salário mensal: jornada semanal × 5 (regra da CLT: 44 h/sem → 220 h; 40 h/sem → 200 h)
  horasMensais(cargaMs, pol) { return (cargaMs / HORA) * pol.dias_semana.length * 5; },
  jornadaSemanalH(cargaMs, pol) { return (cargaMs / HORA) * pol.dias_semana.length; },
  valorHora(salario, cargaMs, pol) { const h = this.horasMensais(cargaMs, pol); return h > 0 && salario > 0 ? salario / h : 0; },
  // Quanto o funcionário recebe por hora extra trabalhada (a hora toda, não só o adicional)
  valorHoraExtra(vh, pol) { return pol.extra_modo === 'valor' ? pol.extra_valor : vh * (1 + pol.extra_valor / 100); },
  // Quanto se desconta por hora não trabalhada
  valorHoraDesconto(vh, pol) { return pol.desc_modo === 'valor' ? pol.desc_valor : vh * (pol.desc_valor / 100); },

  // Resumo do mês que contém `ref`, até agora.
  //  • hora extra = o que passou da carga em cada dia (dia sem expediente: tudo que se trabalhou)
  //  • hora faltante = o que faltou da carga em cada dia de expediente JÁ ENCERRADO (hoje só conta depois da meia-noite),
  //    e só a partir do dia em que o desconto foi ligado e do dia em que a pessoa entrou na empresa
  //  • se o desconto está ligado, as horas extras cobrem as faltantes antes de qualquer desconto: elas viram horário normal
  //    e deixam de ser pagas como extra; só o que sobrar de falta é descontado
  //  • salário nunca fica abaixo de zero
  resumoMes({ ints, cargaMs, salario, politica, vinculoEm, ref, agora }) {
    const pol = this.politica(politica), agenda = Calculo.agenda(cargaMs, pol);
    const [m0, m1] = Calculo.periodo('mes', ref ?? agora), hoje0 = Calculo.inicioDia(agora);
    const fimLaco = Math.min(m1, Calculo.somarDias(hoje0, 1));
    const desde = pol.desc_ativo ? Math.max(vinculoEm ? Calculo.inicioDia(vinculoEm) : 0, pol.desc_desde ? Calculo.inicioDia(pol.desc_desde) : 0) : Infinity;
    let extraMs = 0, faltaMs = 0;
    for (let d0 = m0; d0 < fimLaco; d0 = Calculo.somarDias(d0, 1)) {
      const esperado = Calculo.esperado(agenda, d0), trab = Calculo.total(ints, d0, Calculo.somarDias(d0, 1));
      extraMs += Math.max(0, trab - esperado);
      if (d0 < hoje0 && d0 >= desde) faltaMs += Math.max(0, esperado - trab);
    }
    const compensadoMs = pol.desc_ativo ? Math.min(extraMs, faltaMs) : 0;
    const extraPagoMs = extraMs - compensadoMs, descontoMs = pol.desc_ativo ? faltaMs - compensadoMs : 0;
    const base = salario > 0 ? salario : 0, definido = base > 0;
    const vh = this.valorHora(base, cargaMs, pol), vhe = this.valorHoraExtra(vh, pol), vhd = this.valorHoraDesconto(vh, pol);
    const valorExtras = definido ? arred(extraPagoMs / HORA * vhe) : 0;
    const valorDescontos = definido ? Math.min(base, arred(descontoMs / HORA * vhd)) : 0;
    return {
      definido, base, valorHora: vh, valorHoraExtra: vhe, valorHoraDesconto: vhd,
      extraMs, faltaMs, compensadoMs, extraPagoMs, descontoMs,
      valorExtras, valorDescontos, total: arred(base + valorExtras - valorDescontos),
      descontoAtivo: pol.desc_ativo, inicio: m0
    };
  }
};
