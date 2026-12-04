import { useEffect, useMemo, useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo } from '../lib/calculo.js';
import { Pagamento, brl, SALARIO_MINIMO_PADRAO } from '../lib/pagamento.js';
import { useRota, useAviso } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { useEmpresaAlvo } from '../seletor.jsx';
import { Icone, Selo, Avatar, Vazio, Esqueleto, Falha, TituloPagina } from '../ui.jsx';

const DIAS = [[0, 'Dom'], [1, 'Seg'], [2, 'Ter'], [3, 'Qua'], [4, 'Qui'], [5, 'Sex'], [6, 'Sáb']];
const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));
const dataBr = ms => new Date(ms).toLocaleDateString('pt-BR');
const dataDaFolga = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }); };

// Escolha "porcentagem" × "valor fixo" + o número
function ModoValor({ idBase, modo, valor, aoModo, aoValor, rotuloPercentual, rotuloFixo, maxPercentual, desabilitado }) {
  return (
    <div className="pilha" style={{ gap: 10 }}>
      <div className="segmentos" role="group" aria-label="Forma de cálculo">
        <button type="button" id={`${idBase}-percentual`} className={modo === 'percentual' ? 'ativo' : ''} disabled={desabilitado} onClick={() => aoModo('percentual')}>{rotuloPercentual}</button>
        <button type="button" id={`${idBase}-valor`} className={modo === 'valor' ? 'ativo' : ''} disabled={desabilitado} onClick={() => aoModo('valor')}>{rotuloFixo}</button>
      </div>
      <div className="campo" style={{ maxWidth: 260 }}>
        <label className="rotulo" htmlFor={`${idBase}-numero`}>{modo === 'percentual' ? 'Porcentagem (%)' : 'Valor por hora (R$)'}</label>
        <input id={`${idBase}-numero`} className="entrada" type="number" inputMode="decimal" step="0.01" min="0" max={modo === 'percentual' ? maxPercentual : 1000}
          disabled={desabilitado} value={valor} onChange={e => aoValor(e.target.value)} />
      </div>
    </div>
  );
}

function Aviso({ children, tipo = '' }) {
  return <div className={'faixa-aviso ' + tipo} role="status"><Icone n="alerta" /><p>{children}</p></div>;
}

/* ---------------------------------------------------------------- horas extras */
function CartaoExtras({ pol, qs, aviso, aoMudar, exemplo, equipe }) {
  const [modo, setModo] = useState(pol.extra_modo), [valor, setValor] = useState(String(pol.extra_valor));
  useEffect(() => { setModo(pol.extra_modo); setValor(String(pol.extra_valor)); }, [pol.extra_modo, pol.extra_valor]);
  const n = num(valor), valido = Number.isFinite(n) && n >= 0;
  const igual = modo === pol.extra_modo && n === pol.extra_valor;
  const trocarModo = m => { if (m === modo) return; setModo(m); setValor(m === 'percentual' ? '50' : '20'); };   // o número de um modo não faz sentido no outro

  const simulada = { ...pol, extra_modo: modo, extra_valor: valido ? n : 0 };
  const vhe = Pagamento.valorHoraExtra(exemplo.vh, simulada);
  const abaixo50 = modo === 'percentual' && valido && n < 50;
  const abaixoLegal = modo === 'valor' && valido ? equipe.filter(f => f.vh > 0 && n < f.vh * 1.5).length : 0;

  const salvar = async () => {
    try { await Api.put('/empresa/pagamento' + qs, { extra_modo: modo, extra_valor: n }); aviso('Pagamento de horas extras salvo.'); aoMudar(); }
    catch (e) { aviso(e.message, 'erro'); }
  };
  return (
    <div className="cartao cartao-pad pilha" id="cartao-extras">
      <div><h3>Horas extras</h3><p className="suave">Quanto o funcionário recebe por hora trabalhada <b>além da carga do dia</b> (ou em dia sem expediente).</p></div>
      <ModoValor idBase="extra" modo={modo} valor={valor} aoModo={trocarModo} aoValor={setValor}
        rotuloPercentual="Porcentagem sobre a hora" rotuloFixo="Valor fixo por hora" maxPercentual={300} />
      <p className="ajuda">
        {modo === 'percentual'
          ? <>A hora normal é o <b>salário ÷ horas do mês</b>. Com <b>{valido ? n : 0}%</b> de adicional, cada hora extra vale <b>{(1 + (valido ? n : 0) / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}×</b> a hora normal.</>
          : <>Cada hora extra paga exatamente o valor informado, para todos os funcionários.</>}
        {' '}Exemplo com salário de <b>{brl(exemplo.salario)}</b>: hora normal <b>{brl(exemplo.vh)}</b> → hora extra <b>{brl(vhe)}</b>.
      </p>
      {abaixo50 && <Aviso>A Constituição (art. 7º, XVI) garante adicional de <b>no mínimo 50%</b> sobre a hora normal. Você pode salvar, mas confira com o seu contador ou acordo coletivo.</Aviso>}
      {abaixoLegal > 0 && <Aviso>Esse valor fixo fica abaixo de 1,5× a hora normal de {abaixoLegal} {abaixoLegal === 1 ? 'funcionário' : 'funcionários'} (adicional mínimo de 50%). Confira com o seu contador.</Aviso>}
      <div className="acoes-topo"><button id="salvar-extras" className="botao botao-primario botao-pequeno" type="button" disabled={!valido || igual} onClick={salvar}>Salvar horas extras</button></div>
    </div>
  );
}

/* ---------------------------------------------------------------- descontos */
function CartaoDescontos({ pol, qs, aviso, aoMudar, exemplo, equipe }) {
  const [ativo, setAtivo] = useState(pol.desc_ativo), [modo, setModo] = useState(pol.desc_modo), [valor, setValor] = useState(String(pol.desc_valor));
  useEffect(() => { setAtivo(pol.desc_ativo); setModo(pol.desc_modo); setValor(String(pol.desc_valor)); }, [pol.desc_ativo, pol.desc_modo, pol.desc_valor]);
  const n = num(valor), valido = Number.isFinite(n) && n >= 0 && (modo !== 'percentual' || n <= 100);
  const igual = ativo === pol.desc_ativo && modo === pol.desc_modo && n === pol.desc_valor;
  const trocarModo = m => { if (m === modo) return; setModo(m); setValor(m === 'percentual' ? '100' : '8'); };

  const simulada = { ...pol, desc_modo: modo, desc_valor: valido ? n : 0 };
  const vhd = Pagamento.valorHoraDesconto(exemplo.vh, simulada);
  const acimaDaHora = ativo && modo === 'valor' && valido ? equipe.filter(f => f.vh > 0 && n > f.vh).length : 0;

  const salvar = async () => {
    const corpo = { desc_ativo: ativo };
    if (valido) { corpo.desc_modo = modo; corpo.desc_valor = n; }
    try { await Api.put('/empresa/pagamento' + qs, corpo); aviso(ativo ? 'Descontos salvos.' : 'Descontos desligados.'); aoMudar(); }
    catch (e) { aviso(e.message, 'erro'); }
  };
  return (
    <div className="cartao cartao-pad pilha" id="cartao-descontos">
      <div><h3>Desconto de salário</h3><p className="suave">Desconta do salário as horas que o funcionário <b>não cumpriu</b> da carga horária.</p></div>
      <label className="caixa-marcar"><input id="desconto-ativo" type="checkbox" checked={ativo} onChange={e => setAtivo(e.target.checked)} /> Calcular desconto por horas não trabalhadas</label>
      {ativo && (
        <>
          <ModoValor idBase="desc" modo={modo} valor={valor} aoModo={trocarModo} aoValor={setValor}
            rotuloPercentual="Porcentagem por hora" rotuloFixo="Valor fixo por hora" maxPercentual={100} />
          <p className="ajuda">
            {modo === 'percentual'
              ? <>Cada hora não trabalhada desconta <b>{valido ? n : 0}%</b> do valor da hora normal (100% = a hora inteira, o desconto proporcional).</>
              : <>Cada hora não trabalhada desconta exatamente o valor informado.</>}
            {' '}Exemplo com salário de <b>{brl(exemplo.salario)}</b>: cada hora faltante desconta <b>{brl(vhd)}</b>.
          </p>
          {acimaDaHora > 0 && <Aviso>Esse valor é maior que a hora normal de {acimaDaHora} {acimaDaHora === 1 ? 'funcionário' : 'funcionários'}. Descontar mais do que a hora não trabalhada pode ser considerado abusivo (CLT, art. 462): confira com o seu contador.</Aviso>}
          <div className="aviso-legal"><Icone n="alerta" /><p>
            <b>Como funciona:</b> só contam os dias de expediente já encerrados, a partir de {pol.desc_ativo && pol.desc_desde ? dataBr(pol.desc_desde) : 'hoje'} (o passado não é cobrado). As <b>horas extras do mês cobrem as horas faltantes antes de qualquer desconto</b>: viram horário normal e deixam de ser pagas como extra. Só o que sobrar de falta é descontado. O desconto nunca passa do salário base.
          </p></div>
        </>
      )}
      <div className="acoes-topo"><button id="salvar-descontos" className="botao botao-primario botao-pequeno" type="button" disabled={!valido || igual} onClick={salvar}>Salvar descontos</button></div>
    </div>
  );
}

/* ---------------------------------------------------------------- dias de trabalho e folgas */
function CartaoDias({ pol, qs, aviso, aoMudar, cargaMs }) {
  const [dias, setDias] = useState(pol.dias_semana), [folgas, setFolgas] = useState(pol.folgas);
  const [data, setData] = useState(''), [nome, setNome] = useState('');
  const chave = JSON.stringify([pol.dias_semana, pol.folgas]);
  useEffect(() => { setDias(pol.dias_semana); setFolgas(pol.folgas); }, [chave]); // eslint-disable-line
  const mudou = JSON.stringify([dias, folgas]) !== chave;
  const alternar = d => setDias(l => (l.includes(d) ? l.filter(x => x !== d) : [...l, d].sort()));
  const semanal = Pagamento.jornadaSemanalH(cargaMs, { dias_semana: dias });

  const adicionar = () => {
    if (!data) return;
    if (folgas.some(f => f.data === data)) { aviso('Esse dia já está na lista.', 'erro'); return; }
    setFolgas(l => [...l, { data, nome: nome.trim() }].sort((a, b) => a.data.localeCompare(b.data))); setData(''); setNome('');
  };
  const salvar = async () => {
    try { await Api.put('/empresa/pagamento' + qs, { dias_semana: dias, folgas }); aviso('Dias de trabalho e folgas salvos.'); aoMudar(); }
    catch (e) { aviso(e.message, 'erro'); }
  };
  return (
    <div className="cartao cartao-pad pilha" id="cartao-dias">
      <div><h3>Dias de trabalho e folgas</h3><p className="suave">Define em quais dias se espera trabalho. Falta de ponto num <b>dia de expediente</b> conta como horas não trabalhadas; o que se trabalha num <b>dia sem expediente</b> conta como hora extra.</p></div>
      <div className="dias-semana" role="group" aria-label="Dias de trabalho na semana">
        {DIAS.map(([d, rotulo]) => <button key={d} type="button" className={dias.includes(d) ? 'ativo' : ''} aria-pressed={dias.includes(d)} onClick={() => alternar(d)}>{rotulo}</button>)}
      </div>
      <p className="ajuda">Jornada semanal com a carga padrão ({Calculo.horasCarga(cargaMs / 60000)} por dia): <b>{semanal.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h</b>. Ela define o valor da hora normal (jornada semanal × 5 = horas pagas no mês).</p>
      {semanal > 44 && <Aviso>A jornada semanal passa de <b>44 horas</b>, o limite da CLT. Confira os dias e a carga horária.</Aviso>}
      {!dias.length && <Aviso tipo="extra">Marque pelo menos um dia de trabalho.</Aviso>}

      <div className="campo">
        <span className="rotulo">Feriados e folgas da empresa (sem expediente)</span>
        <div className="linha-campo linha-folga">
          <input id="folga-data" className="entrada" type="date" aria-label="Data da folga" value={data} onChange={e => setData(e.target.value)} />
          <input id="folga-nome" className="entrada" maxLength={60} placeholder="Ex.: Natal" aria-label="Nome da folga" value={nome} onChange={e => setNome(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); adicionar(); } }} />
          <button id="folga-adicionar" className="botao botao-pequeno" type="button" disabled={!data} onClick={adicionar}><Icone n="mais" />Adicionar</button>
        </div>
      </div>
      {folgas.length > 0 && (
        <ul className="lista-folgas">
          {folgas.map(f => (
            <li key={f.data}><span><b>{dataDaFolga(f.data)}</b>{f.nome && <span className="suave"> · {f.nome}</span>}</span>
              <button className="botao-icone pequeno perigo" type="button" aria-label={`Remover a folga de ${f.data}`} onClick={() => setFolgas(l => l.filter(x => x.data !== f.data))}><Icone n="lixo" /></button></li>
          ))}
        </ul>
      )}
      <div className="acoes-topo"><button id="salvar-dias" className="botao botao-primario botao-pequeno" type="button" disabled={!mudou || !dias.length} onClick={salvar}>Salvar dias e folgas</button></div>
    </div>
  );
}

/* ---------------------------------------------------------------- salário base de cada funcionário */
function LinhaSalario({ f, pol, minimo, qs, aviso, aoMudar }) {
  const [valor, setValor] = useState(f.salario_base == null ? '' : String(f.salario_base));
  useEffect(() => setValor(f.salario_base == null ? '' : String(f.salario_base)), [f.salario_base]);
  const n = num(valor), vazio = valor === '', valido = vazio || (Number.isFinite(n) && n >= minimo);
  const igual = (vazio && f.salario_base == null) || n === f.salario_base;
  const cargaMs = Calculo.cargaMs(f.carga_min), vh = Pagamento.valorHora(Number.isFinite(n) ? n : 0, cargaMs, pol);
  const salvar = async e => {
    e.preventDefault();
    try { await Api.put(`/funcionarios/${f.id}` + qs, { salario_base: vazio ? null : n }); aviso(vazio ? `Salário de ${f.nome.split(' ')[0]} removido.` : `Salário de ${f.nome.split(' ')[0]} salvo.`); aoMudar(); }
    catch (x) { aviso(x.message, 'erro'); }
  };
  return (
    <form className="item linha-salario" onSubmit={salvar}>
      <div className="item-info"><Avatar nome={f.nome} /><div><b>{f.nome}</b>
        <span className="suave">{vh > 0 ? `Hora normal ${brl(vh)} · hora extra ${brl(Pagamento.valorHoraExtra(vh, pol))} · carga ${Calculo.horasCarga(f.carga_min)}/dia` : `Carga ${Calculo.horasCarga(f.carga_min)} por dia`}</span></div></div>
      {f.salario_base == null && <Selo tipo="aviso">Sem salário</Selo>}
      <div className="campo-moeda">
        <span aria-hidden="true">R$</span>
        <input className="entrada" type="number" inputMode="decimal" step="0.01" min={minimo} placeholder={String(minimo).replace('.', ',')} aria-label={`Salário base de ${f.nome}`}
          value={valor} onChange={e => setValor(e.target.value)} aria-invalid={!valido} />
      </div>
      <button className="botao botao-pequeno" type="submit" disabled={!valido || igual}>Salvar</button>
    </form>
  );
}

/* ---------------------------------------------------------------- tela */
export default function EmpresaPagamento() {
  const { ir } = useRota(), aviso = useAviso();
  const { empresaId, pronto, seletor, qs } = useEmpresaAlvo();
  const { dados, erro, recarregar } = useDados(() => Api.get('/funcionarios' + qs), [empresaId], { ativo: pronto && !!empresaId, aoVivo: true });
  const pol = useMemo(() => Pagamento.politica(dados && dados.empresa.pagamento), [dados]);
  const minimo = (dados && dados.empresa.salario_minimo) || SALARIO_MINIMO_PADRAO;
  const mudou = () => recarregar(true);

  // Valor da hora de cada funcionário com salário (alimenta exemplos e avisos) e um exemplo geral
  const equipe = useMemo(() => (dados ? dados.funcionarios.map(f => ({ id: f.id, vh: Pagamento.valorHora(f.salario_base || 0, Calculo.cargaMs(f.carga_min), pol) })) : []), [dados, pol]);
  const exemplo = useMemo(() => {
    if (!dados) return { salario: minimo, vh: 0 };
    const ref = dados.funcionarios.find(f => f.salario_base);
    const salario = ref ? ref.salario_base : minimo;
    return { salario, vh: Pagamento.valorHora(salario, Calculo.cargaMs(ref ? ref.carga_min : dados.empresa.carga_min), pol) };
  }, [dados, pol, minimo]);

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Salários" texto="Defina o salário base, o pagamento das horas extras e o desconto das horas não trabalhadas.">
        <button className="botao botao-pequeno" type="button" onClick={() => ir('empresa-equipe')}><Icone n="equipe" />Equipe</button>
        <button className="botao botao-pequeno" type="button" onClick={() => ir('relatorio')}><Icone n="relatorio" />Relatórios</button>
      </TituloPagina>
      {seletor}

      {!empresaId && pronto && <div className="cartao"><Vazio icone="predio" titulo="Escolha uma empresa" texto="Selecione uma empresa acima para definir os salários." /></div>}
      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {empresaId && !dados && !erro && <Esqueleto linhas={4} />}

      {dados && (
        <>
          <div className="grade-regras">
            <CartaoExtras pol={pol} qs={qs} aviso={aviso} aoMudar={mudou} exemplo={exemplo} equipe={equipe} />
            <CartaoDescontos pol={pol} qs={qs} aviso={aviso} aoMudar={mudou} exemplo={exemplo} equipe={equipe} />
          </div>
          <CartaoDias pol={pol} qs={qs} aviso={aviso} aoMudar={mudou} cargaMs={Calculo.cargaMs(dados.empresa.carga_min)} />

          <div className="cartao" id="cartao-salarios">
            <div className="cartao-titulo"><h3>Salário base dos funcionários</h3><span className="suave">mínimo {brl(minimo)}</span></div>
            <div className="lista">
              {!dados.funcionarios.length && <Vazio icone="equipe" titulo="Nenhum funcionário ainda" texto="Passe o código da empresa para a sua equipe criar a conta como funcionário." />}
              {dados.funcionarios.map(f => <LinhaSalario key={f.id} f={f} pol={pol} minimo={minimo} qs={qs} aviso={aviso} aoMudar={mudou} />)}
            </div>
          </div>
          <div className="aviso-legal"><Icone n="alerta" /><p>Os valores são uma <b>previsão em tempo real</b> calculada a partir dos pontos batidos e das regras acima; não substituem a folha de pagamento. Não incluem INSS, IRRF, FGTS, adicional noturno, DSR sobre horas extras nem outros encargos. Mudar uma regra recalcula também os dias anteriores do mês. Confira com o seu contador.</p></div>
        </>
      )}
    </section>
  );
}
