// Testes do cálculo de salário, hora extra e desconto (a regra fica em fonte/src/lib/pagamento.js).
// Uso:  node testes/testar_calculo.mjs      (precisa só do Node; não mexe em banco nenhum)
process.env.TZ = 'America/Sao_Paulo';
const { Calculo } = await import('../fonte/src/lib/calculo.js');
const { Pagamento, brl } = await import('../fonte/src/lib/pagamento.js');

let passou = 0, falhou = 0;
const ok = (nome, cond, detalhe = '') => { if (cond) { passou++; console.log('  OK     ' + nome); } else { falhou++; console.log('  FALHOU ' + nome + '  ' + detalhe); } };
const perto = (a, b) => Math.abs(a - b) < 0.011;

// Dezembro de 2026: dia 1 = terça-feira. "AGORA" = dia 22 (terça) às 12:00, então os dias 1–21 estão encerrados.
const T = (dia, h = 0, m = 0) => new Date(2026, 11, dia, h, m).getTime();
const AGORA = T(22, 12);
const CARGA = 8 * 3600e3;
const turnos = lista => lista.flatMap(([dia, ini, fim]) => [{ tipo: 'entrada', data: T(dia, ini) }, { tipo: 'saida', data: T(dia, fim) }]);
const calc = (lista, politica = {}, extra = {}) => {
  const ints = Calculo.intervalos(turnos(lista), AGORA);
  return Pagamento.resumoMes({ ints, cargaMs: CARGA, salario: 1621, politica, vinculoEm: T(1), ref: AGORA, agora: AGORA, ...extra });
};
// Dias de expediente de 1 a 21 de dezembro (seg–sex): 1-4, 7-11, 14-18, 21  → 15 dias. Trabalhados cheios (8h) para isolar o teste.
const DIAS = [1, 2, 3, 4, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21];
const cheios = (exceto = []) => DIAS.filter(d => !exceto.includes(d)).map(d => [d, 8, 16]);
const DESC = { desc_ativo: true, desc_desde: T(1) };

console.log('\n1) Valor da hora e hora extra (porcentagem)');
let r = calc([...cheios([3]), [3, 8, 18]]);
ok('hora normal = salário ÷ 200 h (8 h × 5 dias × 5)', perto(r.valorHora, 8.105), r.valorHora);
ok('2 h extras em um dia', r.extraMs === 2 * 3600e3, r.extraMs);
ok('50% de adicional: hora extra vale 1,5 × a hora normal', perto(r.valorHoraExtra, 12.1575), r.valorHoraExtra);
ok('valor das extras = 2 × R$ 12,16', perto(r.valorExtras, 24.32), r.valorExtras);
ok('total = base + extras', perto(r.total, 1621 + 24.32), r.total);
ok('sem desconto ligado nada é descontado, mesmo com faltas', calc([...cheios([2, 3]), [3, 8, 10]]).valorDescontos === 0);

console.log('\n2) Hora extra em valor fixo');
r = calc([...cheios([3]), [3, 8, 18]], { extra_modo: 'valor', extra_valor: 20 });
ok('2 h × R$ 20,00 = R$ 40,00', perto(r.valorExtras, 40), r.valorExtras);

console.log('\n3) Desconto por horas não trabalhadas');
r = calc([...cheios([3]), [3, 8, 14]], DESC);
ok('dia com 6 h de 8 h: faltam 2 h', r.faltaMs === 2 * 3600e3, r.faltaMs);
ok('100% da hora: desconto = 2 × R$ 8,105', perto(r.valorDescontos, 16.21), r.valorDescontos);
ok('total = base − desconto', perto(r.total, 1621 - 16.21), r.total);
r = calc([...cheios([3]), [3, 8, 14]], { ...DESC, desc_valor: 50 });
ok('50% da hora: metade', perto(r.valorDescontos, 8.1), r.valorDescontos);
r = calc([...cheios([3]), [3, 8, 14]], { ...DESC, desc_modo: 'valor', desc_valor: 12 });
ok('valor fixo R$ 12,00 por hora: 2 h = R$ 24,00', perto(r.valorDescontos, 24), r.valorDescontos);
r = calc(cheios([2, 3]), DESC);
ok('dia inteiro sem ponto (falta) = 8 h de cada dia', r.faltaMs === 16 * 3600e3, r.faltaMs);

console.log('\n4) Horas extras cobrem as faltas (viram horário normal, sem desconto)');
r = calc([...cheios([3, 4]), [3, 8, 14], [4, 8, 18]], DESC);
ok('2 h a menos num dia e 2 h a mais em outro: nada descontado', r.valorDescontos === 0 && r.descontoMs === 0, JSON.stringify(r));
ok('e nenhuma extra paga (as 2 h viraram horário normal)', r.valorExtras === 0 && r.extraPagoMs === 0);
ok('o resumo mostra 2 h compensadas', r.compensadoMs === 2 * 3600e3);
ok('total = só o salário base', r.total === 1621);
r = calc([...cheios([3, 4]), [3, 8, 13], [4, 8, 17]], DESC);
ok('3 h a menos e 1 h a mais: 1 h cobre, sobram 2 h de desconto', r.compensadoMs === 3600e3 && r.descontoMs === 2 * 3600e3);
ok('...e extras pagas = 0', r.extraPagoMs === 0);
r = calc([...cheios([3, 4]), [3, 8, 15], [4, 8, 19]], DESC);
ok('1 h a menos e 3 h a mais: 1 h cobre, 2 h extras continuam pagas', r.compensadoMs === 3600e3 && r.extraPagoMs === 2 * 3600e3 && r.descontoMs === 0);
ok('...paga 2 × R$ 12,16', perto(r.valorExtras, 24.32));
r = calc([...cheios([3, 4]), [3, 8, 14], [4, 8, 18]], { desc_ativo: false });
ok('com o desconto DESLIGADO as extras são pagas por inteiro (não há o que cobrir)', r.extraPagoMs === 2 * 3600e3 && r.compensadoMs === 0);

console.log('\n5) Quando o desconto começa a valer');
r = calc([...cheios([3]), [3, 8, 14]], { desc_ativo: true, desc_desde: T(10) });
ok('falta anterior ao dia em que o desconto foi ligado não é cobrada', r.faltaMs === 0, r.faltaMs);
r = calc([...cheios([3]), [3, 8, 14]], DESC, { vinculoEm: T(10) });
ok('dias antes de a pessoa entrar na empresa não contam como falta', r.faltaMs === 0, r.faltaMs);
r = calc(cheios(), DESC);
ok('o dia de hoje (ainda em andamento) nunca gera desconto', r.faltaMs === 0);
r = calc([...cheios(), [22, 8, 10]], DESC);
ok('trabalhou só 2 h hoje até agora: nada descontado ainda', r.faltaMs === 0 && r.descontoMs === 0);

console.log('\n6) Dias sem expediente');
r = calc([...cheios(), [5, 9, 13]]);
ok('trabalhar no sábado: as 4 h são extras', r.extraMs === 4 * 3600e3, r.extraMs);
r = calc(cheios(), { ...DESC, folgas: [{ data: '2026-12-08', nome: 'Feriado' }] });
ok('trabalhar num feriado: as 8 h daquele dia são extras', r.extraMs === 8 * 3600e3, r.extraMs);
r = calc(cheios([8]), { ...DESC, folgas: [{ data: '2026-12-08', nome: 'Feriado' }] });
ok('feriado: dia 8 sem ponto não gera desconto', r.faltaMs === 0, r.faltaMs);
r = calc(cheios([8]), DESC);
ok('o mesmo dia 8 sem feriado é falta de 8 h', r.faltaMs === 8 * 3600e3, r.faltaMs);
r = calc(cheios(), { dias_semana: [1, 2, 3, 4, 5, 6] });
ok('com sábado como dia de trabalho, a hora normal cai (48 h/sem → 240 h)', perto(r.valorHora, 1621 / 240), r.valorHora);

console.log('\n7) Segurança dos valores');
r = calc(cheios([2, 3, 4]), { ...DESC, desc_modo: 'valor', desc_valor: 1000 });
ok('o desconto nunca passa do salário base', r.valorDescontos === 1621 && r.total === 0, JSON.stringify(r));
r = calc([], {}, { salario: null });
ok('sem salário definido: não calcula valores (mas as horas continuam)', r.definido === false && r.total === 0 && r.valorExtras === 0);
r = calc([], {}, { salario: 0 });
ok('salário zero = não definido', r.definido === false);

console.log('\n8) Turno aberto conta ao vivo');
{
  const regs = [...turnos(cheios([22])), { tipo: 'entrada', data: T(22, 0, 30) }];
  const cedo = T(22, 9, 0), tarde = T(22, 12, 0);
  const a = Pagamento.resumoMes({ ints: Calculo.intervalos(regs, cedo), cargaMs: CARGA, salario: 1621, politica: {}, vinculoEm: T(1), ref: cedo, agora: cedo });
  const b = Pagamento.resumoMes({ ints: Calculo.intervalos(regs, tarde), cargaMs: CARGA, salario: 1621, politica: {}, vinculoEm: T(1), ref: tarde, agora: tarde });
  ok('entrou 00:30: às 09:00 tem 8,5 h → 0,5 h extra', a.extraMs === 1800e3, a.extraMs);
  ok('às 12:00 tem 11,5 h → 3,5 h extra: o total sobe sozinho', b.extraMs === 3.5 * 3600e3 && b.total > a.total, `${a.total} → ${b.total}`);
}

console.log('\n9) Compatibilidade e formatação');
ok('sem regras da empresa a carga vale todo dia (como antes)', Calculo.agenda(CARGA, undefined) === CARGA);
ok('dia() aceita carga numérica', Calculo.dia(Calculo.intervalos(turnos([[2, 8, 18]]), AGORA), T(2), CARGA).extra === 2 * 3600e3);
ok('formata em reais', brl(1621).replace(/\s/g, ' ') === 'R$ 1.621,00', brl(1621));

console.log(`\n${passou} testes passaram, ${falhou} falharam.`);
process.exit(falhou ? 1 : 0);
