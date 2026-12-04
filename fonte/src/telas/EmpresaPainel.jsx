import { useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo, MAX_TURNO } from '../lib/calculo.js';
import { Pagamento, brl } from '../lib/pagamento.js';
import { SalarioCompacto } from '../cartaoSalario.jsx';
import { useSessao, useRota, useAgora, useAviso, useConfirmar } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Selo, Avatar, Vazio, Esqueleto, TituloPagina, copiarTexto } from '../ui.jsx';

export default function EmpresaPainel() {
  const { dados, carregar } = useSessao(), { ir } = useRota(), aviso = useAviso(), confirmar = useConfirmar();
  const agora = useAgora(1000);
  const [codigo, setCodigo] = useState(dados.empresa.codigo);
  const hoje0 = Calculo.inicioDia(agora);

  // Atualiza na hora quando alguém bate o ponto (tempo real) e, por garantia, a cada 30 s
  const { dados: d, erro, ligado } = useDados(async () => {
    const [m0] = Calculo.periodo('mes', Date.now());     // o mês inteiro: o salário de cada um depende dos dias anteriores
    const [eq, rg, lc] = await Promise.all([Api.get('/funcionarios'), Api.get('/registros' + Api.qs({ de: m0 - MAX_TURNO, limite: 20000 })), Api.get('/locais')]);
    return { eq, rg, lc, em: Date.now() };
  }, [], { intervalo: 30000, aoVivo: true });

  const novoCodigo = async () => {
    if (!await confirmar('Gerar novo código?', 'O código atual deixa de valer para novos cadastros. Quem já está na empresa não é afetado.', 'Gerar novo código')) return;
    try { const r = await Api.post('/empresa/codigo'); setCodigo(r.codigo); carregar(); aviso('Novo código gerado.'); } catch (e) { aviso(e.message, 'erro'); }
  };

  let cartoes = null, trabalhando = 0, somaMs = 0, somaExtra = 0, comExtra = 0, folha = 0, semSalario = 0;
  if (d) {
    const por = Calculo.porFuncionario(d.rg.registros), locais = new Map(d.lc.locais.map(l => [l.id, l.nome]));
    cartoes = d.eq.funcionarios.map(f => {
      const regs = por.get(f.id) || [], sit = Calculo.situacao(regs, agora);
      const cargaBase = Calculo.cargaMs(f.carga_min), carga = Calculo.agenda(cargaBase, d.eq.empresa.pagamento), ints = Calculo.intervalos(regs, agora);
      const dia = Calculo.dia(ints, hoje0, carga);
      const salario = Pagamento.resumoMes({ ints, cargaMs: cargaBase, salario: f.salario_base, politica: d.eq.empresa.pagamento, vinculoEm: f.vinculo_em, ref: agora, agora });
      if (salario.definido) folha += salario.total; else semSalario++;
      if (sit.trabalhando) trabalhando++;
      somaMs += dia.trabalhado; somaExtra += dia.extra; if (dia.extra > 0) comExtra++;
      const deHoje = regs.filter(r => r.data >= hoje0), ultima = deHoje[deHoje.length - 1];
      const rodape = sit.trabalhando ? `Entrou às ${Calculo.hora(sit.desde)}` : ultima ? `Última saída às ${Calculo.hora(ultima.data)}` : 'Sem registro hoje';
      const alerta = !f.ativo ? ['erro', 'Suspenso'] : !f.local_id ? ['aviso', 'Sem local'] : !f.tem_rosto ? ['aviso', 'Sem rosto'] : null;
      return (
        <article key={f.id} className={'cartao cartao-func clicavel ' + (sit.trabalhando ? 'trabalhando' : '')} onClick={() => ir('relatorio', { funcionarioId: f.id })}>
          <div className="cartao-func-topo">
            <Avatar nome={f.nome} trabalhando={sit.trabalhando} />
            <div><b>{f.nome}</b><span className="suave">{locais.get(f.local_id) || 'Local não definido'}</span></div>
          </div>
          <time className="cron-equipe">{Calculo.hms(dia.trabalhado)}</time>
          <div className="carga-linha"><span>Carga {Calculo.horasCarga(f.carga_min)}/dia</span>
            {dia.extra > 0 ? <span className="e-extra">Hora extra {Calculo.hmExtra(dia.extra)}</span> : <span>{dia.restante && dia.trabalhado ? `faltam ${Calculo.hm(dia.restante)}` : ''}</span>}</div>
          <SalarioCompacto resumo={salario} />
          <div className="cartao-func-rodape">
            <Selo tipo={sit.trabalhando ? 'ok' : ''} ponto={sit.trabalhando}>{sit.trabalhando ? 'Trabalhando' : 'Fora'}</Selo>
            <span>{rodape}</span>{alerta && <Selo tipo={alerta[0]}>{alerta[1]}</Selo>}
          </div>
        </article>
      );
    });
  }

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo={dados.empresa.nome} texto="Acompanhe o tempo de trabalho e as horas extras da equipe.">
        <span className={'ao-vivo' + (ligado ? ' ligado' : '')} title={ligado ? 'Recebendo atualizações em tempo real' : 'Atualizando a cada 30 segundos'}><i />{ligado ? 'Ao vivo' : 'Atualização periódica'}</span>
        <button className="botao botao-pequeno" type="button" onClick={() => ir('empresa-pagamento')}><Icone n="dinheiro" />Salários</button>
        <button className="botao botao-pequeno" type="button" onClick={() => ir('relatorio')}><Icone n="relatorio" />Relatórios</button>
      </TituloPagina>

      <div className="grade-estat">
        <div className="estat destaque"><span>Trabalhando agora</span><b>{d ? trabalhando : '–'}</b></div>
        <div className="estat"><span>Funcionários</span><b>{d ? d.eq.funcionarios.length : '–'}</b></div>
        <div className="estat"><span>Tempo da equipe hoje</span><b>{d ? Calculo.hms(somaMs) : '–'}</b></div>
        <div className="estat extra"><span>Horas extras hoje</span><b>{d ? (somaExtra > 0 ? Calculo.hmExtra(somaExtra) : '0h00') : '–'}</b>{d && comExtra > 0 && <small>{comExtra} {comExtra === 1 ? 'funcionário' : 'funcionários'}</small>}</div>
        <div className="estat salario" id="estat-folha"><span>Salários previstos no mês</span><b>{d ? brl(folha) : '–'}</b>{d && semSalario > 0 && <small>{semSalario} sem salário definido</small>}</div>
        <div className="estat"><span>Locais de trabalho</span><b>{d ? d.lc.locais.length : '–'}</b></div>
      </div>

      <div className="cartao cartao-codigo">
        <div className="texto"><b>Código da empresa</b><p className="suave">Os funcionários usam este código ao criar a conta.</p></div>
        <span className="codigo">{codigo}</span>
        <div className="acoes-topo">
          <button className="botao botao-pequeno" type="button" onClick={() => copiarTexto(codigo, aviso)}><Icone n="copiar" />Copiar</button>
          <button className="botao botao-pequeno" type="button" onClick={novoCodigo}>Gerar novo</button>
        </div>
      </div>

      <div className="pilha">
        <div className="titulo-pagina"><h3>Equipe agora</h3><span className="suave">{d ? 'Atualizado às ' + Calculo.hora(d.em) : ''}</span></div>
        {erro && !d && <div className="cartao"><Vazio icone="alerta" titulo="Não foi possível carregar" texto={erro} /></div>}
        {!d && !erro && <Esqueleto linhas={3} />}
        {d && (cartoes.length
          ? <div className="grade-equipe">{cartoes}</div>
          : <div className="cartao"><Vazio icone="equipe" titulo="Nenhum funcionário ainda" texto="Passe o código da empresa para a sua equipe criar a conta como funcionário." /></div>)}
      </div>
    </section>
  );
}
