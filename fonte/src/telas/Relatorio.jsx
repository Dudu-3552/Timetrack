import { useMemo, useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo, MAX_TURNO } from '../lib/calculo.js';
import { Pagamento, brl } from '../lib/pagamento.js';
import { nomeMes } from '../cartaoSalario.jsx';
import { useAviso } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { useEmpresaAlvo } from '../seletor.jsx';
import { Icone, Selo, Avatar, Vazio, Esqueleto, Falha, TituloPagina } from '../ui.jsx';

const NOME = { dia: 'Dia', semana: 'Semana', mes: 'Mês' };
const Turno = ({ t }) => (
  <span className={'turno ' + (t.aberto ? 'aberto' : t.fim === null ? 'incompleto' : '')}>
    {Calculo.hora(t.ini)} → {t.aberto ? 'agora' : t.fim === null ? 'sem saída' : Calculo.hora(t.fim)}
  </span>
);

export default function Relatorio({ params }) {
  const aviso = useAviso();
  const { empresaId, pronto, seletor, qs } = useEmpresaAlvo();
  const [tipo, setTipo] = useState('dia'), [ref, setRef] = useState(Date.now());
  const [abertos, setAbertos] = useState(() => new Set(params && params.funcionarioId ? [params.funcionarioId] : []));
  const refDia = Calculo.inicioDia(ref);

  const { dados, erro, recarregar } = useDados(async () => {
    const sem = Calculo.periodo('semana', refDia), mes = Calculo.periodo('mes', refDia);
    const de = Math.min(sem[0], mes[0]) - MAX_TURNO, ate = Math.max(sem[1], mes[1]) + MAX_TURNO;
    const [eq, rg] = await Promise.all([Api.get('/funcionarios' + qs), Api.get('/registros' + Api.qs({ empresa_id: empresaId, de, ate, limite: 20000 }))]);
    return { eq, rg };
  }, [empresaId, refDia], { ativo: pronto && !!empresaId, intervalo: 60000, aoVivo: true });

  // Para cada funcionário: tempo e horas extras no dia, na semana e no mês (em torno da data escolhida) + detalhamento do período
  const modelo = useMemo(() => {
    if (!dados) return [];
    const agora = Date.now(), por = Calculo.porFuncionario(dados.rg.registros);
    const politica = dados.eq.empresa.pagamento;
    const pessoas = new Map(dados.eq.funcionarios.map(f => [f.id, { nome: f.nome, carga_min: f.carga_min, salario_base: f.salario_base, vinculo_em: f.vinculo_em }]));
    for (const r of dados.rg.registros) if (!pessoas.has(r.funcionario_id)) pessoas.set(r.funcionario_id, { nome: r.funcionario_nome || 'Ex-funcionário', carga_min: dados.eq.empresa.carga_min, salario_base: null, vinculo_em: null });
    const [p0, p1] = Calculo.periodo(tipo, ref);
    return [...pessoas].sort((a, b) => a[1].nome.localeCompare(b[1].nome, 'pt-BR')).map(([id, f]) => {
      const ints = Calculo.intervalos(por.get(id) || [], agora), cargaBase = Calculo.cargaMs(f.carga_min), carga = Calculo.agenda(cargaBase, politica);
      const tot = p => { const [i, e] = Calculo.periodo(p, ref); return [Calculo.total(ints, i, e), Calculo.extras(ints, carga, i, e)]; };
      const dias = [];
      for (let d0 = p0; d0 < p1; d0 = Calculo.somarDias(d0, 1)) {
        const d1 = Calculo.somarDias(d0, 1);
        const turnos = ints.filter(i => i.ini < d1 && (i.fim === null ? i.ini >= d0 : i.fim > d0 && i.ini < d1));
        if (turnos.length) dias.push({ d0, turnos, ...Calculo.dia(ints, d0, carga) });
      }
      const [dia, extraDia] = tot('dia'), [semana, extraSemana] = tot('semana'), [mes, extraMes] = tot('mes');
      const pagto = Pagamento.resumoMes({ ints, cargaMs: cargaBase, salario: f.salario_base, politica, vinculoEm: f.vinculo_em, ref, agora });
      return { id, nome: f.nome, carga_min: f.carga_min, carga: cargaBase, pagto, dia, extraDia, semana, extraSemana, mes, extraMes,
        periodo: Calculo.total(ints, p0, p1), extraPeriodo: Calculo.extras(ints, carga, p0, p1), dias, trabalhando: ints.some(i => i.aberto) };
    });
  }, [dados, tipo, ref]);

  const passo = n => setRef(r => tipo === 'dia' ? Calculo.somarDias(r, n) : tipo === 'semana' ? Calculo.somarDias(r, 7 * n) : Calculo.somarMeses(r, n));
  const alternar = id => setAbertos(s => { const x = new Set(s); x.has(id) ? x.delete(id) : x.add(id); return x; });

  // Planilha: uma linha por funcionário por dia (turnos, carga, trabalhado e hora extra)
  const baixarCsv = () => {
    const hm = ms => `${Math.floor(ms / 3600e3)}:${Calculo.p2(Math.floor(ms / 60e3) % 60)}`;
    const linhas = [['Funcionário', 'Data', 'Turnos', 'Carga diária (h:mm)', 'Trabalhado (h:mm)', 'Hora extra (h:mm)']];
    for (const m of modelo) for (const d of m.dias) {
      const turnos = d.turnos.map(t => `${Calculo.hora(t.ini)}-${t.aberto ? 'em andamento' : t.fim === null ? 'sem saída' : Calculo.hora(t.fim)}`).join(' / ');
      linhas.push([m.nome, new Date(d.d0).toLocaleDateString('pt-BR'), turnos, hm(m.carga), hm(d.trabalhado), hm(d.extra)]);
    }
    if (linhas.length === 1) { aviso('Não há registros neste período.', 'erro'); return; }
    const csv = '\ufeff' + linhas.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const nomeEmpresa = dados ? dados.eq.empresa.nome : 'empresa';
    a.download = `relatorio-${nomeEmpresa.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${tipo}-${new Date(ref).toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  // Folha do mês escolhido: uma linha por funcionário com o que compõe o salário
  const baixarFolha = () => {
    const hm = ms => `${Math.floor(ms / 3600e3)}:${Calculo.p2(Math.floor(ms / 60e3) % 60)}`, n2 = v => v.toFixed(2).replace('.', ',');
    const linhas = [['Funcionário', 'Mês', 'Salário base (R$)', 'Valor da hora normal (R$)', 'Horas extras feitas (h:mm)', 'Horas não trabalhadas (h:mm)', 'Horas extras que cobriram faltas (h:mm)',
      'Horas extras pagas (h:mm)', 'Horas descontadas (h:mm)', 'Valor das horas extras (R$)', 'Descontos (R$)', 'Total previsto (R$)']];
    for (const m of modelo) {
      const p = m.pagto;
      linhas.push([m.nome, nomeMes(p.inicio), p.definido ? n2(p.base) : 'não definido', p.definido ? n2(p.valorHora) : '', hm(p.extraMs), hm(p.faltaMs), hm(p.compensadoMs), hm(p.extraPagoMs), hm(p.descontoMs),
        n2(p.valorExtras), n2(p.valorDescontos), p.definido ? n2(p.total) : '']);
    }
    if (!modelo.length) { aviso('Não há funcionários neste relatório.', 'erro'); return; }
    const csv = '\ufeff' + linhas.map(l => l.map(c => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `folha-${(dados ? dados.eq.empresa.nome : 'empresa').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date(ref).toISOString().slice(0, 7)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  const folha = modelo.reduce((s, m) => s + (m.pagto.definido ? m.pagto.total : 0), 0), semSalario = modelo.filter(m => !m.pagto.definido).length;
  const comTempo = modelo.filter(m => m.periodo > 0).length, totalMs = modelo.reduce((s, m) => s + m.periodo, 0), totalExtra = modelo.reduce((s, m) => s + m.extraPeriodo, 0);
  const comExtra = modelo.filter(m => m.extraPeriodo > 0).length;
  const alertaAlgum = modelo.some(m => m.dias.some(d => d.alerta));
  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Relatórios" texto="Horas trabalhadas e horas extras de cada funcionário.">
        <button className="botao botao-pequeno" type="button" onClick={baixarCsv}><Icone n="baixar" />Baixar planilha (CSV)</button>
        <button id="baixar-folha" className="botao botao-pequeno" type="button" onClick={baixarFolha}><Icone n="dinheiro" />Baixar folha do mês (CSV)</button>
      </TituloPagina>
      {seletor}

      <div className="barra-filtros">
        <div className="segmentos" role="group" aria-label="Período do detalhamento">
          {Object.keys(NOME).map(p => <button key={p} type="button" className={p === tipo ? 'ativo' : ''} onClick={() => setTipo(p)}>{NOME[p]}</button>)}
        </div>
        <div className="navegador-data">
          <button className="botao-icone pequeno" type="button" aria-label="Período anterior" onClick={() => passo(-1)}><Icone n="esq" /></button>
          <b>{Calculo.rotuloPeriodo(tipo, ref)}</b>
          <button className="botao-icone pequeno" type="button" aria-label="Próximo período" onClick={() => passo(1)}><Icone n="dir" /></button>
        </div>
        <button className="botao botao-pequeno" type="button" onClick={() => setRef(Date.now())}>Hoje</button>
      </div>

      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {!empresaId && pronto && <div className="cartao"><Vazio icone="predio" titulo="Escolha uma empresa" texto="Selecione uma empresa acima para ver o relatório." /></div>}
      {empresaId && !dados && !erro && <Esqueleto linhas={4} />}

      {dados && (
        <>
          <div className="grade-estat">
            <div className="estat"><span>Tempo total · {NOME[tipo].toLowerCase()}</span><b>{Calculo.hm(totalMs)}</b></div>
            <div className="estat extra"><span>Horas extras · {NOME[tipo].toLowerCase()}</span><b>{totalExtra > 0 ? Calculo.hmExtra(totalExtra) : '0h00'}</b>{comExtra > 0 && <small>{comExtra} {comExtra === 1 ? 'funcionário' : 'funcionários'}</small>}</div>
            <div className="estat salario" id="estat-folha"><span>Salários previstos · {nomeMes(ref)}</span><b>{brl(folha)}</b>{semSalario > 0 && <small>{semSalario} sem salário definido</small>}</div>
            <div className="estat"><span>Funcionários com registro</span><b>{comTempo} <small style={{ fontSize: '.5em' }}>de {modelo.length}</small></b></div>
            <div className="estat"><span>Média por funcionário</span><b>{comTempo ? Calculo.hm(totalMs / comTempo) : '—'}</b></div>
          </div>
          {alertaAlgum && (
            <div className="faixa-aviso extra" role="status"><Icone n="alerta" /><p>Há dias com <b>mais de 2 horas extras</b>, acima do limite legal diário da CLT (art. 59). Abra o detalhamento e confira.</p></div>
          )}
          <div className="pilha">
            {!modelo.length && <div className="cartao"><Vazio icone="equipe" titulo="Nenhum funcionário ainda" texto="Quando a equipe começar a bater ponto, o relatório aparece aqui." /></div>}
            {modelo.map(m => {
              const aberto = tipo === 'dia' || abertos.has(m.id);
              return (
                <article key={m.id} className="cartao func-relatorio">
                  <div className="func-relatorio-topo">
                    <div className="item-info"><Avatar nome={m.nome} trabalhando={m.trabalhando} />
                      <div><b>{m.nome}</b><span className="suave">Carga {Calculo.horasCarga(m.carga_min)}/dia {m.trabalhando && <Selo tipo="ok" ponto>Trabalhando</Selo>}</span></div></div>
                    <div className="trio">
                      <div><span>Dia</span><b>{Calculo.hm(m.dia)}</b><small>{m.extraDia > 0 ? `${Calculo.hmExtra(m.extraDia)} extra` : ''}</small></div>
                      <div><span>Semana</span><b>{Calculo.hm(m.semana)}</b><small>{m.extraSemana > 0 ? `${Calculo.hmExtra(m.extraSemana)} extra` : ''}</small></div>
                      <div><span>Mês</span><b>{Calculo.hm(m.mes)}</b><small>{m.extraMes > 0 ? `${Calculo.hmExtra(m.extraMes)} extra` : ''}</small></div>
                    </div>
                    {tipo !== 'dia' && <button className="botao-icone" type="button" aria-expanded={aberto} aria-label={`Mostrar detalhes de ${m.nome}`} onClick={() => alternar(m.id)}>
                      <Icone n="baixo" style={{ transform: `rotate(${aberto ? 180 : 0}deg)` }} /></button>}
                  </div>
                  <div className="func-relatorio-salario">
                    {m.pagto.definido ? (
                      <>
                        <span>Salário de {nomeMes(m.pagto.inicio)}</span><b>{brl(m.pagto.total)}</b>
                        <span className="suave">base {brl(m.pagto.base)}{m.pagto.valorExtras > 0 && <> · extras <i className="mais">+ {brl(m.pagto.valorExtras)}</i></>}{m.pagto.valorDescontos > 0 && <> · descontos <i className="menos">− {brl(m.pagto.valorDescontos)}</i></>}{m.pagto.compensadoMs > 0 && <> · {Calculo.hm(m.pagto.compensadoMs)} de extras cobriram faltas</>}</span>
                      </>
                    ) : <><span>Salário de {nomeMes(m.pagto.inicio)}</span><b className="suave">não definido</b></>}
                  </div>
                  {aberto && (
                    <div className="detalhe-dias">
                      {m.dias.length ? m.dias.map(d => {
                        const ext = Calculo.diaExtenso(d.d0);
                        return (
                          <div className="detalhe-dia" key={d.d0}><b>{ext === 'Hoje' || ext === 'Ontem' ? ext : Calculo.dataCurta(d.d0)}</b>
                            <div className="turnos">{d.turnos.map((t, i) => <Turno key={i} t={t} />)}</div>
                            <span className="tempo">{Calculo.hm(d.trabalhado)}{d.extra > 0 && <small className={d.alerta ? 'alerta' : ''}>{Calculo.hmExtra(d.extra)} extra{d.alerta ? ' · acima de 2 h' : ''}</small>}</span></div>
                        );
                      }) : <div className="detalhe-dia" style={{ gridTemplateColumns: '1fr' }}><span className="suave">Sem registros neste período.</span></div>}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          <div className="aviso-legal"><Icone n="alerta" /><p>Hora extra = tempo trabalhado no dia além da carga horária definida (máximo de 8 h por dia). O cálculo usa a carga atual e as regras de pagamento atuais (em Salários) para todos os dias do mês, não desconta intervalos nem aplica adicional noturno ou DSR: confira com o seu contador ou acordo coletivo.</p></div>
        </>
      )}
    </section>
  );
}
